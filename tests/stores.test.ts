import assert from "node:assert/strict";
import { resolveStorePaths } from "../src/stores.ts";

const explicit = resolveStorePaths({
  agentDir: "/tmp/agent",
  sharedRoot: "/srv/shared-memory",
  hostId: "host-a",
  projectId: "pi-agent-memory-main",
  enableProjectStore: true,
});

assert.equal(explicit.personalShared, "/srv/shared-memory/personal");
assert.equal(explicit.projectShared, "/srv/shared-memory/projects/pi-agent-memory-main");
assert.equal(explicit.personalLocal, "/tmp/agent/pi-agent-memory/hosts/host-a/personal");
assert.equal(explicit.projectLocal, "/tmp/agent/pi-agent-memory/hosts/host-a/projects/pi-agent-memory-main");
assert.equal(explicit.sharedPortable, true);

const fallback = resolveStorePaths({
  agentDir: "/tmp/agent",
  sharedRoot: undefined,
  hostId: "host-a",
  projectId: undefined,
  enableProjectStore: false,
});

assert.equal(fallback.personalShared, "/tmp/agent/pi-agent-memory/shared-fallback/personal");
assert.equal(fallback.projectShared, undefined);
assert.equal(fallback.sharedPortable, false);

console.log("store tests passed");
