import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import { parseMemoryFile } from "../src/memory-files.ts";
import { readStoreMetadata } from "../src/store-metadata.ts";
import { runDreamMaintenance, shouldRunDream } from "../src/dream.ts";
import type { ResolvedStorePaths } from "../src/stores.ts";

assert.equal(
  shouldRunDream({
    nowMs: Date.parse("2026-06-09T12:00:00Z"),
    lastDreamAtMs: Date.parse("2026-06-08T09:00:00Z"),
    sessionCountSinceLastDream: 4,
    mutationCountSinceLastDream: 15,
    minHoursBetweenRuns: 24,
    minSessions: 3,
    minMutations: 12,
  }),
  true,
);

assert.equal(
  shouldRunDream({
    nowMs: Date.parse("2026-06-09T12:00:00Z"),
    lastDreamAtMs: Date.parse("2026-06-09T02:00:00Z"),
    sessionCountSinceLastDream: 4,
    mutationCountSinceLastDream: 15,
    minHoursBetweenRuns: 24,
    minSessions: 3,
    minMutations: 12,
  }),
  false,
);

assert.equal(
  shouldRunDream({
    nowMs: Date.parse("2026-06-09T12:00:00Z"),
    lastDreamAtMs: Date.parse("2026-06-08T09:00:00Z"),
    sessionCountSinceLastDream: 2,
    mutationCountSinceLastDream: 15,
    minHoursBetweenRuns: 24,
    minSessions: 3,
    minMutations: 12,
  }),
  false,
);

assert.equal(
  shouldRunDream({
    nowMs: Date.parse("2026-06-09T12:00:00Z"),
    lastDreamAtMs: Date.parse("2026-06-08T09:00:00Z"),
    sessionCountSinceLastDream: 4,
    mutationCountSinceLastDream: 11,
    minHoursBetweenRuns: 24,
    minSessions: 3,
    minMutations: 12,
  }),
  false,
);

assert.equal(
  shouldRunDream({
    nowMs: Date.parse("2026-06-09T12:00:00Z"),
    lastDreamAtMs: Number.NaN,
    sessionCountSinceLastDream: 4,
    mutationCountSinceLastDream: 15,
    minHoursBetweenRuns: 24,
    minSessions: 3,
    minMutations: 12,
  }),
  true,
);

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-dream-"));
const backend = createFsMemoryBackend();
const stores: ResolvedStorePaths = {
  personalShared: join(root, "shared", "personal"),
  personalLocal: join(root, "hosts", "host-a", "personal"),
  sharedPortable: false,
};
await backend.writeText(join(stores.personalShared, "a.md"), `---\nname: a\ndescription: Duplicate title\nmetadata: {}\n---\nKeep this one.\n`);
await backend.writeText(join(stores.personalShared, "b.md"), `---\nname: b\ndescription: Duplicate title\nmetadata: {}\n---\nArchive duplicate.\n`);
await backend.writeText(join(stores.personalShared, ".pi-store.json"), JSON.stringify({
  schemaVersion: 1,
  scope: "personal",
  portability: "agent-local",
  lastMaintenanceAt: null,
  lastDreamAt: null,
  sessionCountSinceLastDream: 5,
  mutationCountSinceLastDream: 13,
}));
const deterministicDream = await runDreamMaintenance({
  backend,
  stores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T12:00:00.000Z"),
});
assert.equal(deterministicDream.source, "deterministic");
assert.equal(deterministicDream.results.find((result) => result.storeKey === "personalShared")?.archivedFiles.length, 1);
assert.equal((await readStoreMetadata({ backend, storeDir: stores.personalShared })).metadata?.lastDreamAt, "2026-06-09T12:00:00.000Z");
assert.equal((await readStoreMetadata({ backend, storeDir: stores.personalShared })).metadata?.sessionCountSinceLastDream, 0);
assert.equal((await readStoreMetadata({ backend, storeDir: stores.personalShared })).metadata?.mutationCountSinceLastDream, 0);

const modelStore = join(root, "model", "personal");
const modelStores: ResolvedStorePaths = {
  personalShared: modelStore,
  personalLocal: join(root, "model", "local"),
  sharedPortable: false,
};
await backend.writeText(join(modelStore, "old.md"), `---\nname: old\ndescription: Old memory\nmetadata: {}\n---\nOld body.\n`);
await backend.writeText(join(modelStore, "secret-existing.md"), `---\nname: secret-existing\ndescription: Secret existing memory\nmetadata: {}\n---\nPublic context remains.\napi_key=super-secret-existing-value\n`);
const currentTranscriptDir = join(root, "transcripts", "current-session");
const otherTranscriptDir = join(root, "transcripts", "other-session");
mkdirSync(currentTranscriptDir, { recursive: true });
mkdirSync(otherTranscriptDir, { recursive: true });
writeFileSync(join(currentTranscriptDir, "current.jsonl"), [
  JSON.stringify({ type: "message", message: { role: "user", content: [{ type: "text", text: "durable current-session context" }] } }),
  JSON.stringify({ type: "message", message: { role: "toolResult", content: [{ type: "text", text: "token=current-tool-result-secret" }] } }),
].join("\n"));
writeFileSync(join(otherTranscriptDir, "other.jsonl"), JSON.stringify({ type: "message", message: { role: "user", content: [{ type: "text", text: "other-session global context must not be used" }] } }));
const prompts: string[] = [];
const modelDream = await runDreamMaintenance({
  backend,
  stores: modelStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:00:00.000Z"),
  transcriptDir: currentTranscriptDir,
  dreamPlanner: async (prompt) => {
    prompts.push(prompt);
    return {
      text: JSON.stringify({
        creates: [{ fileName: "new.md", title: "Explicit dream title", description: "Dream hook text", body: "New body.", metadata: { scope: "personal", type: "instruction" } }],
        archives: [{ storeKey: "personalShared", fileName: "old.md" }],
      }),
      usedModelRef: "test/model",
      usedSessionFallback: false,
    };
  },
});
assert.equal(modelDream.source, "llm");
assert.equal(modelDream.usedModelRef, "test/model");
assert.equal(prompts[0].includes("Store summaries"), true);
assert.equal(prompts[0].includes("Old body."), true);
assert.equal(prompts[0].includes("Public context remains."), true);
assert.equal(prompts[0].includes("super-secret-existing-value"), false);
assert.equal(prompts[0].includes("[REDACTED_SECRET]"), true);
assert.equal(prompts[0].includes("durable current-session context"), true);
assert.equal(prompts[0].includes("current-tool-result-secret"), false);
assert.equal(prompts[0].includes("[redacted toolResult output]"), true);
assert.equal(prompts[0].includes("other-session global context must not be used"), false);
assert.equal(await backend.readText(join(modelStore, "old.md")), null);
const modelDreamCreated = parseMemoryFile((await backend.readText(join(modelStore, "new.md"))) ?? "");
assert.equal(modelDreamCreated.body.includes("New body."), true);
assert.equal(modelDreamCreated.metadata.type, "user");
assert.equal(modelDreamCreated.metadata.title, "Explicit dream title");
const modelDreamIndex = await backend.readText(join(modelStore, "MEMORY.md"));
assert.equal(modelDreamIndex?.includes("[Explicit dream title](new.md)"), true);
assert.equal(modelDreamIndex?.includes("Dream hook text"), true);

const archiveOnlyRoot = join(root, "archive-only");
const archiveOnlyStores: ResolvedStorePaths = {
  personalShared: join(archiveOnlyRoot, "shared"),
  personalLocal: join(archiveOnlyRoot, "local"),
  sharedPortable: false,
};
await backend.writeText(join(archiveOnlyStores.personalShared, "same.md"), `---\nname: same\ndescription: Shared memory\nmetadata: {}\n---\nShared body.\n`);
await backend.writeText(join(archiveOnlyStores.personalLocal, "same.md"), `---\nname: same\ndescription: Local memory\nmetadata: {}\n---\nLocal body.\n`);
const archiveOnlyDream = await runDreamMaintenance({
  backend,
  stores: archiveOnlyStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:15:00.000Z"),
  dreamPlanner: async () => JSON.stringify({ creates: [], archives: ["personalShared/same.md"] }),
});
assert.equal(archiveOnlyDream.source, "llm");
assert.equal(await backend.readText(join(archiveOnlyStores.personalShared, "same.md")), null);
assert.equal(await backend.readText(join(archiveOnlyStores.personalLocal, "same.md")) !== null, true);
assert.equal(archiveOnlyDream.results.find((result) => result.storeKey === "personalShared")?.archivedFiles.includes("same.md"), true);
assert.equal(archiveOnlyDream.results.find((result) => result.storeKey === "personalLocal")?.archivedFiles.includes("same.md"), false);

const unqualifiedArchiveStores: ResolvedStorePaths = {
  personalShared: join(root, "unqualified-archive", "shared"),
  personalLocal: join(root, "unqualified-archive", "local"),
  sharedPortable: false,
};
await backend.writeText(join(unqualifiedArchiveStores.personalShared, "same.md"), `---\nname: same\ndescription: Shared memory\nmetadata: {}\n---\nShared body.\n`);
await backend.writeText(join(unqualifiedArchiveStores.personalLocal, "same.md"), `---\nname: same\ndescription: Local memory\nmetadata: {}\n---\nLocal body.\n`);
const unqualifiedArchiveDream = await runDreamMaintenance({
  backend,
  stores: unqualifiedArchiveStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:20:00.000Z"),
  dreamPlanner: async () => JSON.stringify({ creates: [], archives: ["same.md"] }),
});
assert.equal(await backend.readText(join(unqualifiedArchiveStores.personalShared, "same.md")) !== null, true);
assert.equal(await backend.readText(join(unqualifiedArchiveStores.personalLocal, "same.md")) !== null, true);
assert.equal(unqualifiedArchiveDream.warnings.some((warning) => warning.includes("malformed archive entries ignored")), true);

const unsafePlanStore = join(root, "unsafe-plan", "personal");
const unsafePlanStores: ResolvedStorePaths = {
  personalShared: unsafePlanStore,
  personalLocal: join(root, "unsafe-plan", "local"),
  sharedPortable: false,
};
await backend.writeText(join(unsafePlanStore, "old.md"), `---\nname: old\ndescription: Old memory\nmetadata: {}\n---\nOld body.\n`);
const unsafePlanDream = await runDreamMaintenance({
  backend,
  stores: unsafePlanStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:30:00.000Z"),
  dreamPlanner: async () => JSON.stringify({
    creates: [{ fileName: "../replacement.md", title: "Replacement", description: "Replacement", body: "Replacement body.", metadata: { scope: "personal" } }],
    archives: [{ storeKey: "personalShared", fileName: "old.md" }],
  }),
});
assert.equal(unsafePlanDream.source, "llm");
assert.equal(await backend.readText(join(unsafePlanStore, "old.md")) !== null, true);
assert.equal(unsafePlanDream.warnings.some((warning) => warning.includes("invalid create target")), true);

const overwritePlanStore = join(root, "overwrite-plan", "personal");
const overwritePlanStores: ResolvedStorePaths = {
  personalShared: overwritePlanStore,
  personalLocal: join(root, "overwrite-plan", "local"),
  sharedPortable: false,
};
await backend.writeText(join(overwritePlanStore, "old.md"), `---\nname: old\ndescription: Existing memory\nmetadata: {}\n---\nExisting body must remain.\n`);
const overwritePlanDream = await runDreamMaintenance({
  backend,
  stores: overwritePlanStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:32:00.000Z"),
  dreamPlanner: async () => JSON.stringify({
    creates: [{ fileName: "old.md", title: "Replacement", description: "Replacement", body: "Replacement body must not overwrite.", metadata: { scope: "personal" } }],
    archives: [{ storeKey: "personalShared", fileName: "old.md" }],
  }),
});
assert.equal(overwritePlanDream.source, "llm");
assert.equal((await backend.readText(join(overwritePlanStore, "old.md")))?.includes("Existing body must remain."), true);
assert.equal((await backend.readText(join(overwritePlanStore, "old.md")))?.includes("Replacement body must not overwrite."), false);
assert.equal(overwritePlanDream.warnings.some((warning) => warning.includes("planned create target already exists")), true);
assert.equal(overwritePlanDream.warnings.some((warning) => warning.includes("planned archives skipped")), true);
assert.equal(overwritePlanDream.results.find((result) => result.storeKey === "personalShared")?.archivedFiles.length, 0);

const secretCreatePlanStore = join(root, "secret-create-plan", "personal");
const secretCreatePlanStores: ResolvedStorePaths = {
  personalShared: secretCreatePlanStore,
  personalLocal: join(root, "secret-create-plan", "local"),
  sharedPortable: false,
};
await backend.writeText(join(secretCreatePlanStore, "old.md"), `---\nname: old\ndescription: Existing memory\nmetadata: {}\n---\nExisting body must remain.\n`);
const secretCreatePlanDream = await runDreamMaintenance({
  backend,
  stores: secretCreatePlanStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:33:00.000Z"),
  dreamPlanner: async () => JSON.stringify({
    creates: [{ fileName: "secret.md", title: "Secret memory", description: "API key memory", body: "api_key=super-secret-value must not be persisted", metadata: { scope: "personal" } }],
    archives: [{ storeKey: "personalShared", fileName: "old.md" }],
  }),
});
assert.equal(secretCreatePlanDream.source, "llm");
assert.equal(await backend.readText(join(secretCreatePlanStore, "secret.md")), null);
assert.equal(await backend.readText(join(secretCreatePlanStore, "old.md")) !== null, true);
assert.equal(secretCreatePlanDream.warnings.some((warning) => warning.includes("planned create looks sensitive")), true);
assert.equal(secretCreatePlanDream.warnings.some((warning) => warning.includes("planned archives skipped")), true);

const mixedMalformedPlanStore = join(root, "mixed-malformed-plan", "personal");
const mixedMalformedPlanStores: ResolvedStorePaths = {
  personalShared: mixedMalformedPlanStore,
  personalLocal: join(root, "mixed-malformed-plan", "local"),
  sharedPortable: false,
};
await backend.writeText(join(mixedMalformedPlanStore, "old.md"), `---\nname: old\ndescription: Old memory\nmetadata: {}\n---\nOld body.\n`);
const mixedMalformedPlanDream = await runDreamMaintenance({
  backend,
  stores: mixedMalformedPlanStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:35:00.000Z"),
  dreamPlanner: async () => JSON.stringify({
    creates: [
      { fileName: "new.md", title: "New memory", description: "New memory", body: "New body.", metadata: { scope: "personal" } },
      { fileName: "missing-body.md", title: "Missing body", description: "Missing body", metadata: { scope: "personal" } },
    ],
    archives: [{ storeKey: "personalShared", fileName: "old.md" }],
  }),
});
assert.equal(mixedMalformedPlanDream.source, "llm");
assert.equal((await backend.readText(join(mixedMalformedPlanStore, "new.md")))?.includes("New body."), true);
assert.equal(await backend.readText(join(mixedMalformedPlanStore, "old.md")) !== null, true);
assert.equal(mixedMalformedPlanDream.warnings.some((warning) => warning.includes("malformed create entries")), true);
assert.equal(mixedMalformedPlanDream.warnings.some((warning) => warning.includes("planned archives skipped")), true);

const verifiedArchiveStore = join(root, "verified-archive", "personal");
const verifiedArchiveStores: ResolvedStorePaths = {
  personalShared: verifiedArchiveStore,
  personalLocal: join(root, "verified-archive", "local"),
  sharedPortable: false,
};
await backend.writeText(join(verifiedArchiveStore, "keep.md"), `---\nname: keep\ndescription: Keep memory\nmetadata: {}\n---\nStill valid body.\npassword is dream-staleness-secret\n`);
const stalenessPrompts: string[] = [];
const verifiedArchiveDream = await runDreamMaintenance({
  backend,
  stores: verifiedArchiveStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:40:00.000Z"),
  dreamPlanner: async () => JSON.stringify({ creates: [{ fileName: "replacement.md", title: "Replacement", description: "Replacement", body: "Replacement body.", metadata: { scope: "personal" } }], archives: [{ storeKey: "personalShared", fileName: "keep.md" }] }),
  stalenessVerifier: async (prompt) => {
    stalenessPrompts.push(prompt);
    return JSON.stringify({ archive: false, reason: "still useful" });
  },
});
assert.equal(stalenessPrompts[0].includes("Still valid body."), true);
assert.equal(stalenessPrompts[0].includes("dream-staleness-secret"), false);
assert.equal(stalenessPrompts[0].includes("[REDACTED_SECRET]"), true);
assert.equal(await backend.readText(join(verifiedArchiveStore, "keep.md")) !== null, true);
assert.equal(verifiedArchiveDream.warnings.some((warning) => warning.includes("planned archive rejected by stalenessVerification")), true);

const failedStalenessStore = join(root, "failed-staleness", "personal");
const failedStalenessStores: ResolvedStorePaths = {
  personalShared: failedStalenessStore,
  personalLocal: join(root, "failed-staleness", "local"),
  sharedPortable: false,
};
await backend.writeText(join(failedStalenessStore, "keep.md"), `---\nname: keep\ndescription: Keep memory\nmetadata: {}\n---\nDo not archive when verification fails.\n`);
const failedStalenessDream = await runDreamMaintenance({
  backend,
  stores: failedStalenessStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:42:00.000Z"),
  dreamPlanner: async () => JSON.stringify({ creates: [], archives: [{ storeKey: "personalShared", fileName: "keep.md" }] }),
  stalenessVerifier: async () => "not json",
});
assert.equal(await backend.readText(join(failedStalenessStore, "keep.md")) !== null, true);
assert.equal(failedStalenessDream.warnings.some((warning) => warning.includes("stalenessVerification failed closed; archive skipped")), true);
assert.equal(failedStalenessDream.results.find((result) => result.storeKey === "personalShared")?.archivedFiles.length, 0);

const failedPlanStore = join(root, "failed-plan", "personal");
const failedPlanStores: ResolvedStorePaths = {
  personalShared: failedPlanStore,
  personalLocal: join(root, "failed-plan", "local"),
  sharedPortable: false,
};
await backend.writeText(join(failedPlanStore, "a.md"), `---\nname: a\ndescription: Duplicate title\nmetadata: {}\n---\nKeep this one.\n`);
await backend.writeText(join(failedPlanStore, "b.md"), `---\nname: b\ndescription: Duplicate title\nmetadata: {}\n---\nPrune duplicate after planner failure.\n`);
await backend.writeText(join(failedPlanStore, ".pi-store.json"), JSON.stringify({
  schemaVersion: 1,
  scope: "personal",
  portability: "agent-local",
  lastMaintenanceAt: null,
  lastDreamAt: "2026-06-08T13:45:00.000Z",
  sessionCountSinceLastDream: 7,
  mutationCountSinceLastDream: 19,
}));
const failedPlanDream = await runDreamMaintenance({
  backend,
  stores: failedPlanStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:45:00.000Z"),
  dreamPlanner: async () => {
    throw new Error("planner unavailable");
  },
});
assert.equal(failedPlanDream.source, "deterministic-fallback");
assert.equal(await backend.readText(join(failedPlanStore, "a.md")) !== null, true);
assert.equal(await backend.readText(join(failedPlanStore, "b.md")), null);
assert.equal(failedPlanDream.results.find((result) => result.storeKey === "personalShared")?.archivedFiles.includes("b.md"), true);
const failedPlanMetadata = (await readStoreMetadata({ backend, storeDir: failedPlanStore })).metadata;
assert.equal(failedPlanMetadata?.lastDreamAt, "2026-06-09T13:45:00.000Z");
assert.equal(failedPlanMetadata?.sessionCountSinceLastDream, 0);
assert.equal(failedPlanMetadata?.mutationCountSinceLastDream, 0);
assert.equal(failedPlanMetadata?.lastMaintenanceAt, "2026-06-09T13:45:00.000Z");
assert.equal(failedPlanDream.warnings.some((warning) => warning.includes("planner unavailable")), true);

const fallbackDream = await runDreamMaintenance({

  backend,
  stores: modelStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T14:00:00.000Z"),
  dreamPlanner: async () => {
    throw new Error("planner unavailable");
  },
});
assert.equal(fallbackDream.source, "deterministic-fallback");
assert.equal(fallbackDream.warnings.some((warning) => warning.includes("planner unavailable")), true);

console.log("dream tests passed");
