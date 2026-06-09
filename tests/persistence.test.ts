import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import { parseMemoryFile } from "../src/memory-files.ts";
import { readStoreMetadata } from "../src/store-metadata.ts";
import {
  applyPersistenceDecisions,
  extractPersistenceCandidates,
  persistExchangeMemories,
  runSaveExtractionWithModelRouter,
  shouldUseHostLocalStore,
} from "../src/persistence.ts";

assert.equal(shouldUseHostLocalStore("Local API runs on http://localhost:4010 on this machine."), true);
assert.equal(shouldUseHostLocalStore("User prefers short commit messages."), false);

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-persist-"));
const backend = createFsMemoryBackend();
const storeDir = join(root, "personal");

await assert.rejects(
  () => applyPersistenceDecisions({
    backend,
    storeDir,
    archiveStamp: "2026-06-09T12-00-00Z",
    candidates: [
      {
        fileName: "../escape.md",
        title: "Unsafe path",
        description: "Unsafe file name",
        body: "Remember this safe content.",
        metadata: {
          type: "reference",
          scope: "personal",
          portability: "shared",
        },
        confidence: 0.95,
      },
    ],
  }),
  /Invalid candidate fileName/,
);

const result = await applyPersistenceDecisions({
  backend,
  storeDir,
  archiveStamp: "2026-06-09T12-00-00Z",
  candidates: [
    {
      fileName: "prefer-short-commit-messages.md",
      title: "Short commits",
      description: "User prefers short commit messages",
      body: "Keep commit messages short and concrete.",
      metadata: {
        type: "feedback",
        scope: "personal",
        portability: "shared",
      },
      confidence: 0.95,
    },
    {
      fileName: "low-confidence.md",
      title: "Low confidence",
      description: "Weak signal",
      body: "Maybe the user likes this.",
      metadata: {
        type: "reference",
        scope: "personal",
        portability: "shared",
      },
      confidence: 0.6,
    },
    {
      fileName: "api-token.md",
      title: "API token",
      description: "Secret token",
      body: "Token is sk-live-secret",
      metadata: {
        type: "reference",
        scope: "personal",
        portability: "shared",
      },
      confidence: 0.99,
    },
    {
      fileName: "local-api.md",
      title: "Local API",
      description: "Local service endpoint",
      body: "Local API runs on http://localhost:4010 on this machine.",
      metadata: {
        type: "reference",
        scope: "personal",
      },
      confidence: 0.95,
    },
  ],
});

assert.equal(result.created, 2);
assert.equal(result.skipped, 2);
const memoryBody = await backend.readText(join(storeDir, "prefer-short-commit-messages.md"));
assert.equal(memoryBody?.includes("Keep commit messages short and concrete."), true);
assert.equal(await backend.readText(join(storeDir, "low-confidence.md")), null);
const localMemory = await backend.readText(join(storeDir, "local-api.md"));
assert.equal(localMemory === null, false);
assert.equal(parseMemoryFile(localMemory ?? "").metadata.portability, "host-local");
const indexBody = await backend.readText(join(storeDir, "MEMORY.md"));
assert.equal(indexBody?.includes("prefer-short-commit-messages.md"), true);

await backend.writeText(join(storeDir, "empty-update.md"), "");
const updateResult = await applyPersistenceDecisions({
  backend,
  storeDir,
  archiveStamp: "2026-06-09T12-01-00Z",
  candidates: [
    {
      fileName: "empty-update.md",
      title: "Empty update",
      description: "Existing empty file should update",
      body: "Replace the empty placeholder.",
      metadata: {
        type: "reference",
        scope: "personal",
        portability: "shared",
      },
      confidence: 0.95,
    },
  ],
});
assert.equal(updateResult.created, 0);
assert.equal(updateResult.updated, 1);

await backend.writeText(join(storeDir, "old-topic.md"), "old topic body\n");
await backend.writeText(join(storeDir, "MEMORY.md"), "- [Renamed topic](old-topic.md) — old hook\n");
const supersessionResult = await applyPersistenceDecisions({
  backend,
  storeDir,
  archiveStamp: "2026-06-09T12-02-00Z",
  candidates: [
    {
      fileName: "new-topic.md",
      title: "Renamed topic",
      description: "new hook",
      body: "New topic body.",
      metadata: {
        type: "reference",
        scope: "personal",
        portability: "shared",
      },
      confidence: 0.95,
    },
  ],
});
assert.equal(supersessionResult.created, 1);
assert.equal(await backend.readText(join(storeDir, "old-topic.md")), null);
assert.equal((await backend.listMarkdownFiles(join(storeDir, ".archive"))).includes("old-topic__2026-06-09T12-02-00Z.md"), true);
const supersededIndex = await backend.readText(join(storeDir, "MEMORY.md"));
assert.equal(supersededIndex?.includes("new-topic.md"), true);
assert.equal(supersededIndex?.includes("old-topic.md"), false);

const extracted = await extractPersistenceCandidates({
  exchangeText: [
    "remember that reviews should mention test results.",
    "I prefer concise status reports.",
    "Always use npm run test before reporting done.",
    "Never use docs/superpowers for this task.",
    "Decision: we're using SQLite for this project.",
    "Reference: https://example.com/design/memory-runtime",
  ].join("\n"),
});
assert.equal(extracted.source, "deterministic");
assert.equal(extracted.candidates.length >= 6, true);
assert.equal(extracted.candidates.some((candidate) => candidate.metadata.type === "preference"), true);
assert.equal(extracted.candidates.some((candidate) => candidate.metadata.type === "decision" && candidate.metadata.scope === "project"), true);
assert.equal(extracted.candidates.some((candidate) => candidate.metadata.type === "reference"), true);
assert.equal(extracted.candidates.every((candidate) => !candidate.fileName.includes("/")), true);

const llmExtracted = await extractPersistenceCandidates({
  exchangeText: "remember that deterministic text should not be used when LLM succeeds.",
  llmExtractor: async () => JSON.stringify({
    candidates: [
      {
        title: "LLM extracted preference",
        description: "LLM extracted user preference",
        body: "Use the LLM extracted candidate.",
        metadata: { type: "preference", scope: "personal" },
        confidence: 0.92,
      },
    ],
  }),
});
assert.equal(llmExtracted.source, "llm");
assert.equal(llmExtracted.candidates.length, 1);
assert.equal(llmExtracted.candidates[0].fileName, "llm-extracted-preference.md");

const fallbackExtracted = await extractPersistenceCandidates({
  exchangeText: "remember that deterministic fallback works.",
  llmExtractor: async () => {
    throw new Error("model unavailable");
  },
});
assert.equal(fallbackExtracted.source, "deterministic-fallback");
assert.equal(fallbackExtracted.candidates.some((candidate) => candidate.body.includes("deterministic fallback works")), true);
assert.equal(fallbackExtracted.warnings.length, 1);

const routerFallbackExtracted = await extractPersistenceCandidates({
  exchangeText: "remember that model-router fallback works.",
  llmExtractor: async () => (await runSaveExtractionWithModelRouter({
    exchangeText: "remember that model-router fallback works.",
    configuredChain: ["missing/model"],
    modelRegistry: {
      find: () => undefined,
      getApiKeyAndHeaders: async () => ({ ok: false, error: "unavailable" }),
    },
  })).text,
});
assert.equal(routerFallbackExtracted.source, "deterministic-fallback");
assert.equal(routerFallbackExtracted.candidates.some((candidate) => candidate.body.includes("model-router fallback works")), true);
assert.match(routerFallbackExtracted.warnings[0], /saveExtraction model extraction failed/);

const routeRoot = mkdtempSync(join(tmpdir(), "pi-agent-memory-route-"));
const routeStores = {
  personalShared: join(routeRoot, "shared", "personal"),
  personalLocal: join(routeRoot, "hosts", "host-a", "personal"),
  projectShared: join(routeRoot, "shared", "projects", "project-a"),
  projectLocal: join(routeRoot, "hosts", "host-a", "projects", "project-a"),
  sharedPortable: true,
};
const persistenceOutcome = await persistExchangeMemories({
  backend,
  stores: routeStores,
  hostId: "host-a",
  projectId: "project-a",
  archiveStamp: "2026-06-09T12-03-00Z",
  exchangeText: [
    "I prefer terse summaries.",
    "Remember that the local dev server runs on localhost port 5173.",
    "Decision: the project standard test runner is Vitest.",
    "Decision: project fixtures live under C:\\work\\pi-agent-memory on this host.",
  ].join("\n"),
});
assert.equal(persistenceOutcome.created, 4);
assert.equal(persistenceOutcome.updated, 0);
assert.equal(persistenceOutcome.skipped, 0);
assert.equal(persistenceOutcome.perStore.personalShared?.created, 1);
assert.equal(persistenceOutcome.perStore.personalLocal?.created, 1);
assert.equal(persistenceOutcome.perStore.projectShared?.created, 1);
assert.equal(persistenceOutcome.perStore.projectLocal?.created, 1);
assert.equal((await backend.listMarkdownFiles(routeStores.personalShared)).some((file) => file !== "MEMORY.md"), true);
assert.equal((await backend.listMarkdownFiles(routeStores.personalLocal)).some((file) => file !== "MEMORY.md"), true);
assert.equal((await backend.listMarkdownFiles(routeStores.projectShared)).some((file) => file !== "MEMORY.md"), true);
assert.equal((await backend.listMarkdownFiles(routeStores.projectLocal)).some((file) => file !== "MEMORY.md"), true);
assert.equal((await readStoreMetadata({ backend, storeDir: routeStores.personalShared })).metadata?.mutationCountSinceLastDream, 1);
assert.equal((await readStoreMetadata({ backend, storeDir: routeStores.personalLocal })).metadata?.mutationCountSinceLastDream, 1);
assert.equal((await readStoreMetadata({ backend, storeDir: routeStores.projectShared })).metadata?.mutationCountSinceLastDream, 1);
assert.equal((await readStoreMetadata({ backend, storeDir: routeStores.projectLocal })).metadata?.mutationCountSinceLastDream, 1);

console.log("persistence tests passed");
