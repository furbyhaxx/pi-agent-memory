import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend, type MemoryBackend } from "../src/backend.ts";
import { pruneActiveStores, reindexActiveStores, reindexStore } from "../src/maintenance.ts";
import { readStoreMetadata } from "../src/store-metadata.ts";
import type { ResolvedStorePaths } from "../src/stores.ts";

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-maintenance-"));
const backend = createFsMemoryBackend();
const storeDir = join(root, "personal");

await backend.writeText(join(storeDir, "prefer-short-commit-messages.md"), `---\nname: prefer-short-commit-messages\ndescription: Short commits\nmetadata:\n  type: feedback\n---\nKeep commit messages short.\n`);
await backend.writeText(join(storeDir, "local-api-port.md"), `---\nname: local-api-port\ndescription: Local API port\nmetadata:\n  type: reference\n---\nRuns on localhost:4010.\n`);

const reindexed = await reindexStore({ backend, storeDir });
const indexBody = await backend.readText(join(storeDir, "MEMORY.md"));
assert.equal(reindexed.entriesWritten, 2);
assert.equal(reindexed.warnings.length, 0);
assert.equal(indexBody?.includes("prefer-short-commit-messages.md"), true);
assert.equal(indexBody?.includes("local-api-port.md"), true);

const titlePreservationStore = join(root, "title-preservation", "personal");
await backend.writeText(join(titlePreservationStore, "metadata-title.md"), `---\nname: metadata-title\ndescription: Hook text, not title\nmetadata:\n  title: Explicit persisted title\n---\nBody.\n`);
await backend.writeText(join(titlePreservationStore, "index-title.md"), `---\nname: index-title\ndescription: Description fallback should not replace manual title\nmetadata: {}\n---\nBody.\n`);
await backend.writeText(join(titlePreservationStore, "MEMORY.md"), "- [Manual index title](index-title.md) — existing hook\n");
await reindexStore({ backend, storeDir: titlePreservationStore });
const titlePreservedIndex = await backend.readText(join(titlePreservationStore, "MEMORY.md"));
assert.equal(titlePreservedIndex?.includes("[Explicit persisted title](metadata-title.md)"), true);
assert.equal(titlePreservedIndex?.includes("[Manual index title](index-title.md)"), true);
assert.equal(titlePreservedIndex?.includes("Description fallback should not replace manual title"), true);

const activeStores: ResolvedStorePaths = {
  personalShared: join(root, "active", "shared", "personal"),
  personalLocal: join(root, "active", "hosts", "host-a", "personal"),
  sharedPortable: true,
};
await backend.writeText(join(activeStores.personalShared, "alpha.md"), `---\nname: alpha\ndescription: Alpha title\nmetadata: {}\n---\nAlpha body.\n`);
const activeReindex = await reindexActiveStores({
  backend,
  stores: activeStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T12:00:00.000Z"),
});
assert.equal(activeReindex.results.find((result) => result.storeKey === "personalShared")?.entriesWritten, 1);
assert.equal((await readStoreMetadata({ backend, storeDir: activeStores.personalShared })).metadata?.lastMaintenanceAt, "2026-06-09T12:00:00.000Z");

const pruneStore = join(root, "prune", "personal");
await backend.writeText(join(pruneStore, "a-first.md"), `---\nname: a-first\ndescription: Duplicate title\nmetadata: {}\n---\nKeep this one.\n`);
await backend.writeText(join(pruneStore, "z-second.md"), `---\nname: z-second\ndescription: Duplicate title\nmetadata: {}\n---\nArchive this duplicate.\n`);
await backend.writeText(join(pruneStore, "unique.md"), `---\nname: unique\ndescription: Unique title\nmetadata: {}\n---\nKeep this too.\n`);
const pruneStores: ResolvedStorePaths = {
  personalShared: pruneStore,
  personalLocal: join(root, "prune", "local-empty"),
  sharedPortable: false,
};
const pruned = await pruneActiveStores({
  backend,
  stores: pruneStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T12:30:00.000Z"),
});
const pruneResult = pruned.results.find((result) => result.storeKey === "personalShared");
assert.deepEqual(pruneResult?.archivedFiles, ["z-second.md"]);
assert.equal(await backend.readText(join(pruneStore, "z-second.md")), null);
assert.equal((await backend.listMarkdownFiles(join(pruneStore, ".archive"))).length, 1);
const prunedIndex = await backend.readText(join(pruneStore, "MEMORY.md"));
assert.equal(prunedIndex?.includes("a-first.md"), true);
assert.equal(prunedIndex?.includes("unique.md"), true);
assert.equal(prunedIndex?.includes("z-second.md"), false);
assert.equal((await readStoreMetadata({ backend, storeDir: pruneStore })).metadata?.lastMaintenanceAt, "2026-06-09T12:30:00.000Z");

const malformedStore = join(root, "malformed", "personal");
await backend.writeText(join(malformedStore, "valid.md"), `---\nname: valid\ndescription: Valid memory\nmetadata: {}\n---\nValid body.\n`);
await backend.writeText(join(malformedStore, "broken.md"), `---\nname: bad: yaml\n---\nBroken body.\n`);
await backend.writeText(join(malformedStore, "MEMORY.md"), "- [Stale](stale.md) — stale\n");
const malformedReindex = await reindexStore({ backend, storeDir: malformedStore });
assert.equal(malformedReindex.entriesWritten, 1);
assert.equal(malformedReindex.warnings.length, 1);
assert.match(malformedReindex.warnings[0], /broken\.md: failed to parse memory file/);
const repairedIndex = await backend.readText(join(malformedStore, "MEMORY.md"));
assert.equal(repairedIndex?.includes("valid.md"), true);
assert.equal(repairedIndex?.includes("broken.md"), false);
assert.equal(repairedIndex?.includes("stale.md"), false);

const verifiedPruneStore = join(root, "verified-prune", "personal");
await backend.writeText(join(verifiedPruneStore, "a-first.md"), `---\nname: a-first\ndescription: Verified duplicate\nmetadata: {}\n---\nKeep this one.\n`);
await backend.writeText(join(verifiedPruneStore, "b-second.md"), `---\nname: b-second\ndescription: Verified duplicate\nmetadata: {}\n---\nDo not archive this one.\npassword is maintenance-staleness-secret\n`);
const stalenessPrompts: string[] = [];
const verifiedPruned = await pruneActiveStores({
  backend,
  stores: {
    personalShared: verifiedPruneStore,
    personalLocal: join(root, "verified-prune", "local-empty"),
    sharedPortable: false,
  },
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T12:40:00.000Z"),
  stalenessVerifier: async (prompt) => {
    stalenessPrompts.push(prompt);
    return JSON.stringify({ archive: false, reason: "not stale" });
  },
});
assert.equal(stalenessPrompts[0].includes("Do not archive this one."), true);
assert.equal(stalenessPrompts[0].includes("maintenance-staleness-secret"), false);
assert.equal(stalenessPrompts[0].includes("[REDACTED_SECRET]"), true);
assert.equal(await backend.readText(join(verifiedPruneStore, "b-second.md")) !== null, true);
assert.equal(verifiedPruned.results.find((result) => result.storeKey === "personalShared")?.warnings.some((warning) => warning.includes("duplicate archive rejected by stalenessVerification")), true);

const failedVerificationPruneStore = join(root, "failed-verification-prune", "personal");
await backend.writeText(join(failedVerificationPruneStore, "a-first.md"), `---\nname: a-first\ndescription: Failed verifier duplicate\nmetadata: {}\n---\nKeep this one.\n`);
await backend.writeText(join(failedVerificationPruneStore, "b-second.md"), `---\nname: b-second\ndescription: Failed verifier duplicate\nmetadata: {}\n---\nDo not archive when verifier output is invalid.\n`);
const failedVerificationPruned = await pruneActiveStores({
  backend,
  stores: {
    personalShared: failedVerificationPruneStore,
    personalLocal: join(root, "failed-verification-prune", "local-empty"),
    sharedPortable: false,
  },
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T12:42:00.000Z"),
  stalenessVerifier: async () => JSON.stringify({ archive: "yes" }),
});
assert.equal(await backend.readText(join(failedVerificationPruneStore, "b-second.md")) !== null, true);
assert.equal(failedVerificationPruned.results.find((result) => result.storeKey === "personalShared")?.archivedFiles.length, 0);
assert.equal(failedVerificationPruned.results.find((result) => result.storeKey === "personalShared")?.warnings.some((warning) => warning.includes("stalenessVerification failed closed; archive skipped")), true);

const archiveFailureStore = join(root, "archive-failure", "personal");
await backend.writeText(join(archiveFailureStore, "a-first.md"), `---\nname: a-first\ndescription: Collision title\nmetadata: {}\n---\nKeep this one.\n`);
await backend.writeText(join(archiveFailureStore, "b-second.md"), `---\nname: b-second\ndescription: Collision title\nmetadata: {}\n---\nArchive succeeds.\n`);
await backend.writeText(join(archiveFailureStore, "c-third.md"), `---\nname: c-third\ndescription: Collision title\nmetadata: {}\n---\nArchive fails and remains active.\n`);
await backend.writeText(join(archiveFailureStore, "unique.md"), `---\nname: unique\ndescription: Unique after failure\nmetadata: {}\n---\nKeep this too.\n`);
await backend.writeText(join(archiveFailureStore, "MEMORY.md"), "- [Stale](b-second.md) — stale\n");
const failingArchiveBackend: MemoryBackend = {
  ...backend,
  async archiveFile(args) {
    if (args.fileName === "c-third.md") throw new Error("simulated archive failure");
    return backend.archiveFile(args);
  },
};
const archiveFailurePruned = await pruneActiveStores({
  backend: failingArchiveBackend,
  stores: {
    personalShared: archiveFailureStore,
    personalLocal: join(root, "archive-failure", "local-empty"),
    sharedPortable: false,
  },
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T12:45:00.000Z"),
});
const archiveFailureResult = archiveFailurePruned.results.find((result) => result.storeKey === "personalShared");
assert.deepEqual(archiveFailureResult?.archivedFiles, ["b-second.md"]);
assert.equal(archiveFailureResult?.warnings.some((warning) => warning.includes("c-third.md: failed to archive duplicate memory file")), true);
const archiveFailureIndex = await backend.readText(join(archiveFailureStore, "MEMORY.md"));
assert.equal(archiveFailureIndex?.includes("a-first.md"), true);
assert.equal(archiveFailureIndex?.includes("b-second.md"), false);
assert.equal(archiveFailureIndex?.includes("c-third.md"), true);
assert.equal(archiveFailureIndex?.includes("unique.md"), true);

console.log("maintenance tests passed");
