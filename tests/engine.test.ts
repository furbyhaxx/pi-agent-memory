import assert from "node:assert/strict";
import { MEMORY_COMMAND_SPECS } from "../src/commands.ts";
import { MemoryEngine } from "../src/engine.ts";
import { resolveCurrentSessionTranscriptDir } from "../src/index.ts";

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
  cwd: "/repo/pi-agent-memory",
  hostId: "host-a",
  projectFingerprint: "github.com/furbyhaxx/pi-agent-memory",
  projectId: "pi-agent-memory-main",
  projectTrusted: true,
  sharedPortable: false,
  configSources: ["/tmp/agent/pi-agent-memory.json"],
  activeStorePaths: {
    personalShared: "/tmp/agent/pi-agent-memory/shared-fallback/personal",
    personalLocal: "/tmp/agent/pi-agent-memory/hosts/host-a/personal",
    projectShared: "/tmp/agent/pi-agent-memory/shared-fallback/projects/pi-agent-memory-main",
    projectLocal: "/tmp/agent/pi-agent-memory/hosts/host-a/projects/pi-agent-memory-main",
  },
  indexedRecallEntryCounts: {
    personalShared: 1,
    personalLocal: 0,
    projectShared: 2,
    projectLocal: 0,
  },
  recallWarnings: ["personalShared/MEMORY.md:2: Invalid MEMORY.md line format: bad"],
  recall: {
    maxCandidates: 8,
    maxInjected: 5,
    maxReminderChars: 6000,
  },
  dream: {
    minHoursBetweenRuns: 24,
    minMutations: 12,
    minSessions: 3,
  },
  modelChains: {
    recallSelection: ["anthropic/claude-sonnet-4"],
    recallSynthesis: [],
    saveExtraction: [],
    mergeDecision: [],
    dream: [],
    stalenessVerification: [],
  },
  modelUsage: {
    recallSelection: {
      usedModelRef: "anthropic/claude-sonnet-4",
      usedSessionFallback: false,
      fallback: false,
      at: "2026-06-09T12:00:00.000Z",
    },
    dream: {
      fallback: true,
      fallbackReason: "dream chain not configured; used deterministic maintenance",
      at: "2026-06-09T12:00:00.000Z",
    },
  },
  lastDreamAt: undefined,
  lastPersistence: {
    source: "deterministic",
    candidateCount: 2,
    created: 1,
    updated: 1,
    skipped: 0,
    warnings: [],
    perStore: {
      personalShared: { created: 1, updated: 0, skipped: 0 },
      projectShared: { created: 0, updated: 1, skipped: 0 },
    },
  },
});
engine.updateLoadedRecallEntries([
  {
    storeKind: "shared",
    title: "Short commits",
    fileName: "prefer-short-commit-messages.md",
    hook: "keep commit messages concise",
    description: "User prefers short commit messages",
    body: "Keep commit messages short and concrete.",
  },
]);
engine.noteRecallDebug({
  prompt: "write a short commit message",
  shortlist: [{ fileName: "prefer-short-commit-messages.md", score: 6 }],
  selected: ["prefer-short-commit-messages.md"],
  reminder: "Shared memory:\n- User prefers short commit messages.",
});

assert.equal(engine.renderStatusReport().includes("host-a"), true);
assert.equal(engine.renderStatusReport().includes("indexedRecallEntries: 3"), true);
assert.equal(engine.renderStatusReport().includes("selectedRecallBodies: 1"), true);
assert.equal(engine.renderStatusReport().includes("indexed recall entries"), true);
assert.equal(engine.renderStatusReport().includes("lastPersistence: deterministic, 1 created, 1 updated, 0 skipped"), true);
assert.equal(engine.renderInspectReport().includes("lastPersistence"), true);
assert.equal(engine.renderRecallDebugReport().includes("prefer-short-commit-messages.md"), true);
assert.equal(engine.renderProjectIdReport().includes("github.com/furbyhaxx/pi-agent-memory"), true);
assert.equal(engine.renderModelsReport().includes("recallSelection: anthropic/claude-sonnet-4"), true);
assert.equal(engine.renderModelsReport().includes("lastUsed=anthropic/claude-sonnet-4"), true);
assert.equal(engine.renderModelsReport().includes("dream:"), true);
assert.equal(engine.renderModelsReport().includes("fallback=dream chain not configured"), true);
assert.equal(engine.renderConfigReport().includes("recall.maxCandidates: 8"), true);
assert.equal(engine.renderConfigReport().includes("recall.maxReminderChars: 6000"), true);
assert.equal(engine.renderRecallDebugReport().includes("runtimeWarnings"), true);
assert.equal(engine.shouldUseProjectMemory({ trustedProject: false, projectId: "pi-agent-memory-main" }), false);
assert.equal(engine.shouldUseProjectMemory({ trustedProject: true, projectId: "pi-agent-memory-main" }), true);
assert.equal(resolveCurrentSessionTranscriptDir({ sessionManager: { getSessionFile: () => "/tmp/current-session/session.jsonl", getSessionDir: () => "/tmp/global-sessions" } } as any), "/tmp/current-session");
assert.equal(resolveCurrentSessionTranscriptDir({ sessionManager: { getSessionFile: () => undefined, getSessionDir: () => "/tmp/current-session-dir" } } as any), "/tmp/current-session-dir");

const distinctReports = new Set(
  ["memory:status", "memory:inspect", "memory:recall-debug", "memory:project-id", "memory:models", "memory:config"].map((command) =>
    engine.renderCommandReport(command),
  ),
);
assert.equal(distinctReports.size, 6);
engine.noteDreamOutcome({
  dreamAt: "2026-06-09T12:15:00.000Z",
  source: "deterministic-fallback",
  results: [],
  warnings: [],
  storeSummaries: [],
  transcriptPreviews: [],
});
assert.equal(engine.renderStatusReport().includes("lastDreamAt: 2026-06-09T12:15:00.000Z"), true);
assert.equal(engine.renderCommandReport("memory:dream").includes("last dream source: deterministic-fallback"), true);
engine.noteDreamOutcome({
  dreamAt: "2026-06-09T12:30:00.000Z",
  source: "deterministic",
  results: [],
  warnings: [],
  storeSummaries: [],
  transcriptPreviews: [],
});
assert.equal(engine.renderCommandReport("memory:dream").includes("last dream source: deterministic"), true);
engine.clearRuntimeState();
assert.equal(engine.getRuntimeState(), undefined);
assert.deepEqual(engine.getRecallIndexEntries(), []);
assert.deepEqual(engine.getRecallEntries(), []);
assert.equal(engine.getRecallDebug(), undefined);
assert.equal(engine.renderStatusReport(), "pi-agent-memory status: no runtime state recorded yet.");

console.log("engine tests passed");
