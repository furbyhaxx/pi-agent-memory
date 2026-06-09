import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_MEMORY_CONFIG,
  loadMemoryConfig,
} from "../src/config.ts";

assert.deepEqual(DEFAULT_MEMORY_CONFIG.memory.sharedRoot, undefined);
assert.equal(DEFAULT_MEMORY_CONFIG.memory.recall.maxCandidates, 8);
assert.equal(DEFAULT_MEMORY_CONFIG.memory.recall.maxInjected, 5);
assert.equal(DEFAULT_MEMORY_CONFIG.memory.recall.maxReminderChars, 6000);
assert.deepEqual(DEFAULT_MEMORY_CONFIG.memory.modelChains.recallSelection, []);

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-config-"));
const agentDir = join(root, "agent");
const cwd = join(root, "project");
mkdirSync(agentDir, { recursive: true });
mkdirSync(join(cwd, ".pi"), { recursive: true });

writeFileSync(
  join(agentDir, "pi-agent-memory.json"),
  JSON.stringify(
    {
      memory: {
        shared_root: "/srv/pi-memory",
        recall: {
          max_candidates: 6,
          max_reminder_chars: 2000,
        },
        model_chains: {
          recall_selection: ["google/gemini-2.5-flash"],
          dream: ["anthropic/claude-sonnet-4.5:high"],
        },
      },
    },
    null,
    2,
  ),
);

writeFileSync(
  join(cwd, ".pi", "pi-agent-memory.json"),
  JSON.stringify(
    {
      memory: {
        recall: {
          maxInjected: 3,
          maxReminderChars: 40,
        },
        projectId: "manual-project-id",
        dream: {
          minSessions: 2,
        },
      },
    },
    null,
    2,
  ),
);

const loaded = loadMemoryConfig(cwd, agentDir);
assert.equal(loaded.config.memory.sharedRoot, "/srv/pi-memory");
assert.equal(loaded.config.memory.recall.maxCandidates, 6);
assert.equal(loaded.config.memory.recall.maxInjected, 3);
assert.equal(loaded.config.memory.recall.maxReminderChars, 40);
assert.equal(loaded.config.memory.dream.minSessions, 2);
assert.equal(loaded.config.memory.projectId, "manual-project-id");
assert.deepEqual(loaded.config.memory.modelChains.recallSelection, ["google/gemini-2.5-flash"]);
assert.deepEqual(loaded.config.memory.modelChains.dream, ["anthropic/claude-sonnet-4.5:high"]);
assert.deepEqual(loaded.sources, [
  join(agentDir, "pi-agent-memory.json"),
  join(cwd, ".pi", "pi-agent-memory.json"),
]);

const untrusted = loadMemoryConfig(cwd, agentDir, { projectTrusted: false });
assert.equal(untrusted.config.memory.sharedRoot, "/srv/pi-memory");
assert.equal(untrusted.config.memory.recall.maxCandidates, 6);
assert.equal(untrusted.config.memory.recall.maxInjected, 5);
assert.equal(untrusted.config.memory.recall.maxReminderChars, 2000);
assert.equal(untrusted.config.memory.dream.minSessions, 3);
assert.deepEqual(untrusted.sources, [join(agentDir, "pi-agent-memory.json")]);

const invalidRoot = mkdtempSync(join(tmpdir(), "pi-agent-memory-invalid-config-"));
const invalidAgentDir = join(invalidRoot, "agent");
const invalidCwd = join(invalidRoot, "project");
mkdirSync(invalidAgentDir, { recursive: true });
mkdirSync(join(invalidCwd, ".pi"), { recursive: true });
writeFileSync(join(invalidAgentDir, "pi-agent-memory.json"), "{ invalid json");
writeFileSync(join(invalidCwd, ".pi", "pi-agent-memory.json"), JSON.stringify({ memory: { recall: { maxInjected: 2 } } }));
const invalidLoaded = loadMemoryConfig(invalidCwd, invalidAgentDir);
assert.equal(invalidLoaded.config.memory.recall.maxCandidates, DEFAULT_MEMORY_CONFIG.memory.recall.maxCandidates);
assert.equal(invalidLoaded.config.memory.recall.maxInjected, 2);
assert.equal(invalidLoaded.warnings.length, 1);
assert.match(invalidLoaded.warnings[0], /failed to parse/);
assert.deepEqual(invalidLoaded.sources, [
  join(invalidAgentDir, "pi-agent-memory.json"),
  join(invalidCwd, ".pi", "pi-agent-memory.json"),
]);

console.log("config tests passed");
