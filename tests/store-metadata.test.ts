import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import {
  ensureStoreMetadata,
  incrementStoreSessionCount,
  readStoreMetadata,
  touchStoreMaintenance,
} from "../src/store-metadata.ts";

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-store-metadata-"));
const backend = createFsMemoryBackend();

const personalSharedDir = join(root, "shared", "personal");
const initial = await ensureStoreMetadata({
  backend,
  storeDir: personalSharedDir,
  context: {
    storeKey: "personalShared",
    hostId: "host-a",
    sharedPortable: true,
  },
});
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
assert.equal(incremented?.sessionCountSinceLastDream, 2);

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
assert.equal(maintained?.lastMaintenanceAt, "2026-06-09T12:00:00.000Z");
assert.equal(maintained?.sessionCountSinceLastDream, 2);

const projectLocalDir = join(root, "hosts", "host-a", "projects", "project-a");
const projectLocal = await ensureStoreMetadata({
  backend,
  storeDir: projectLocalDir,
  context: {
    storeKey: "projectLocal",
    hostId: "host-a",
    projectId: "project-a",
    sharedPortable: false,
  },
});
assert.equal(projectLocal.scope, "project");
assert.equal(projectLocal.portability, "host-local");
assert.equal(projectLocal.hostId, "host-a");
assert.equal(projectLocal.projectId, "project-a");

console.log("store metadata tests passed");
