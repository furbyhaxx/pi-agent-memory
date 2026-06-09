import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import { parseMemoryFile } from "../src/memory-files.ts";
import { applyPersistenceDecisions, shouldUseHostLocalStore } from "../src/persistence.ts";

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

console.log("persistence tests passed");
