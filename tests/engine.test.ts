import assert from "node:assert/strict";
import { MEMORY_COMMAND_SPECS } from "../src/commands.ts";
import { MemoryEngine } from "../src/engine.ts";

assert.deepEqual(
  MEMORY_COMMAND_SPECS.map((command) => command.name),
  [
    "memory:status",
    "memory:inspect",
    "memory:search",
    "memory:recall-debug",
    "memory:dream",
    "memory:reindex",
    "memory:prune",
    "memory:project-id",
    "memory:models",
    "memory:config",
  ],
);

const engine = new MemoryEngine({
  now: () => Date.parse("2026-06-09T12:00:00Z"),
});

engine.noteRuntimeState({
  hostId: "host-a",
  projectId: "pi-agent-memory-main",
  sharedPortable: false,
  configSources: ["/tmp/agent/pi-agent-memory.json"],
  lastDreamAt: undefined,
});
engine.noteRecallDebug({
  prompt: "write a short commit message",
  shortlist: [{ fileName: "prefer-short-commit-messages.md", score: 6 }],
  selected: ["prefer-short-commit-messages.md"],
  reminder: "Shared memory:\n- User prefers short commit messages.",
});

assert.equal(engine.renderStatusReport().includes("host-a"), true);
assert.equal(engine.renderRecallDebugReport().includes("prefer-short-commit-messages.md"), true);
assert.equal(engine.shouldUseProjectMemory({ trustedProject: false, projectId: "pi-agent-memory-main" }), false);
assert.equal(engine.shouldUseProjectMemory({ trustedProject: true, projectId: "pi-agent-memory-main" }), true);

console.log("engine tests passed");
