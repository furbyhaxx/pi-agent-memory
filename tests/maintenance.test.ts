import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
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
assert.equal(indexBody?.includes("prefer-short-commit-messages.md"), true);
assert.equal(indexBody?.includes("local-api-port.md"), true);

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
assert.equal((await readStoreMetadata({ backend, storeDir: activeStores.personalShared }))?.lastMaintenanceAt, "2026-06-09T12:00:00.000Z");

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
assert.equal((await readStoreMetadata({ backend, storeDir: pruneStore }))?.lastMaintenanceAt, "2026-06-09T12:30:00.000Z");

console.log("maintenance tests passed");
