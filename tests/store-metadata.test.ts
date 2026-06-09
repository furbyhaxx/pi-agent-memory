import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import {
  ensureStoreMetadata,
  incrementStoreMutationCount,
  incrementStoreSessionCount,
  readStoreMetadata,
  touchStoreMaintenance,
} from "../src/store-metadata.ts";

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-store-metadata-"));
const backend = createFsMemoryBackend();

const personalSharedDir = join(root, "shared", "personal");
const initialResult = await ensureStoreMetadata({
  backend,
  storeDir: personalSharedDir,
  context: {
    storeKey: "personalShared",
    hostId: "host-a",
    sharedPortable: true,
  },
});
const initial = initialResult.metadata;
assert.equal(initialResult.warnings.length, 0);
assert.equal(initial.schemaVersion, 1);
assert.equal(initial.scope, "personal");
assert.equal(initial.portability, "portable");
assert.equal(initial.hostId, undefined);
assert.equal(initial.projectId, undefined);
assert.equal(initial.lastMaintenanceAt, null);
assert.equal(initial.lastDreamAt, null);
assert.equal(initial.sessionCountSinceLastDream, 0);
assert.equal(initial.mutationCountSinceLastDream, 0);

await incrementStoreSessionCount({
  backend,
  storeDir: personalSharedDir,
  context: {
    storeKey: "personalShared",
    hostId: "host-a",
    sharedPortable: true,
  },
});
await incrementStoreSessionCount({
  backend,
  storeDir: personalSharedDir,
  context: {
    storeKey: "personalShared",
    hostId: "host-a",
    sharedPortable: true,
  },
});
const incremented = await readStoreMetadata({ backend, storeDir: personalSharedDir });
assert.equal(incremented.warnings.length, 0);
assert.equal(incremented.metadata?.sessionCountSinceLastDream, 2);

await touchStoreMaintenance({
  backend,
  storeDir: personalSharedDir,
  at: "2026-06-09T12:00:00.000Z",
  context: {
    storeKey: "personalShared",
    hostId: "host-a",
    sharedPortable: true,
  },
});
const maintained = await readStoreMetadata({ backend, storeDir: personalSharedDir });
assert.equal(maintained.warnings.length, 0);
assert.equal(maintained.metadata?.lastMaintenanceAt, "2026-06-09T12:00:00.000Z");
assert.equal(maintained.metadata?.sessionCountSinceLastDream, 2);

const projectLocalDir = join(root, "hosts", "host-a", "projects", "project-a");
const projectLocal = (await ensureStoreMetadata({
  backend,
  storeDir: projectLocalDir,
  context: {
    storeKey: "projectLocal",
    hostId: "host-a",
    projectId: "project-a",
    sharedPortable: false,
  },
})).metadata;
assert.equal(projectLocal.scope, "project");
assert.equal(projectLocal.portability, "host-local");
assert.equal(projectLocal.hostId, "host-a");
assert.equal(projectLocal.projectId, "project-a");

const malformedDir = join(root, "malformed");
await backend.writeText(join(malformedDir, ".pi-store.json"), "{not json");
const malformedRead = await readStoreMetadata({ backend, storeDir: malformedDir });
assert.equal(malformedRead.metadata, null);
assert.equal(malformedRead.warnings.length, 1);
assert.match(malformedRead.warnings[0], /failed to parse store metadata/);
const recovered = await incrementStoreSessionCount({
  backend,
  storeDir: malformedDir,
  context: {
    storeKey: "personalLocal",
    hostId: "host-a",
    sharedPortable: false,
  },
});
assert.equal(recovered.metadata.sessionCountSinceLastDream, 1);
assert.equal(recovered.warnings.length, 1);
const recoveredRead = await readStoreMetadata({ backend, storeDir: malformedDir });
assert.equal(recoveredRead.warnings.length, 0);
assert.equal(recoveredRead.metadata?.sessionCountSinceLastDream, 1);

const concurrentDir = join(root, "concurrent-metadata");
await ensureStoreMetadata({
  backend,
  storeDir: concurrentDir,
  context: {
    storeKey: "personalShared",
    hostId: "host-a",
    sharedPortable: true,
  },
});
const slowMetadataBackend = {
  ...backend,
  async readText(path: string) {
    const value = await backend.readText(path);
    if (path.endsWith(".pi-store.json")) await new Promise((resolve) => setTimeout(resolve, 10));
    return value;
  },
};
await Promise.all(Array.from({ length: 10 }, () => incrementStoreMutationCount({
  backend: slowMetadataBackend,
  storeDir: concurrentDir,
  context: {
    storeKey: "personalShared",
    hostId: "host-a",
    sharedPortable: true,
  },
  amount: 1,
})));
assert.equal((await readStoreMetadata({ backend, storeDir: concurrentDir })).metadata?.mutationCountSinceLastDream, 10);

console.log("store metadata tests passed");
