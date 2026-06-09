import assert from "node:assert/strict";
import { join } from "node:path";
import type { MemoryBackend } from "../src/backend.ts";
import { DEFAULT_MEMORY_CONFIG } from "../src/config.ts";
import { MemoryEngine } from "../src/engine.ts";
import {
  canRouteModelAction,
  loadRecallIndexFromStores,
  loadSelectedRecallEntriesFromStores,
  prepareRecallRuntimeInjection,
  type LoadedRecallIndexEntry,
} from "../src/index.ts";
import type { ResolvedStorePaths } from "../src/stores.ts";

assert.equal(canRouteModelAction([], "session/model", {}), true);
assert.equal(canRouteModelAction([], undefined, {}), false);
assert.equal(canRouteModelAction(["configured/model"], undefined, {}), true);
assert.equal(canRouteModelAction(["configured/model"], "session/model", undefined), false);

const personalShared = "/tmp/pi-agent-memory-runtime/personal";
const personalLocal = "/tmp/pi-agent-memory-runtime/local";
const stores: ResolvedStorePaths = {
  personalShared,
  personalLocal,
  sharedPortable: false,
};

const reads: string[] = [];
const files = new Map<string, string>([
  [
    join(personalShared, "MEMORY.md"),
    [
      `- [Short commits](short-commits.md) — keep commit messages concise`,
      `- [Unused memory](unused.md) — unrelated deployment detail`,
      `- [Traversal](../outside.md) — malicious traversal`,
      `malformed index line`,
    ].join("\n"),
  ],
  [join(personalLocal, "MEMORY.md"), ""],
  [
    join(personalShared, "short-commits.md"),
    `---\nname: short-commits\ndescription: User prefers short commit messages\nmetadata: {}\n---\nKeep commit messages short and concrete.`,
  ],
  [
    join(personalShared, "unused.md"),
    `---\nname: unused\ndescription: Unused memory\nmetadata: {}\n---\nThis body should not be read unless selected.`,
  ],
  [join("/tmp/pi-agent-memory-runtime", "outside.md"), "outside-store secret"],
]);

const backend: MemoryBackend = {
  async readText(path) {
    reads.push(path);
    return files.get(path) ?? null;
  },
  async writeText() {
    throw new Error("writeText should not be called");
  },
  async listMarkdownFiles() {
    throw new Error("listMarkdownFiles should not be called");
  },
  async archiveFile() {
    throw new Error("archiveFile should not be called");
  },
};

const loadedIndex = await loadRecallIndexFromStores(stores, backend);
assert.deepEqual(loadedIndex.entries.map((entry) => entry.fileName), ["short-commits.md", "unused.md"]);
assert.equal(loadedIndex.warnings.length, 2);
assert.deepEqual(reads, [join(personalShared, "MEMORY.md"), join(personalLocal, "MEMORY.md")]);
assert.equal(reads.includes(join(personalShared, "short-commits.md")), false);
assert.equal(reads.includes(join(personalShared, "unused.md")), false);
assert.equal(reads.includes(join("/tmp/pi-agent-memory-runtime", "outside.md")), false);

const loadedBodies = await loadSelectedRecallEntriesFromStores(
  loadedIndex.entries.filter((entry) => entry.fileName === "short-commits.md"),
  backend,
);
assert.deepEqual(loadedBodies.entries.map((entry) => entry.fileName), ["short-commits.md"]);
assert.equal(reads.includes(join(personalShared, "short-commits.md")), true);
assert.equal(reads.includes(join(personalShared, "unused.md")), false);
assert.equal(reads.includes(join("/tmp/pi-agent-memory-runtime", "outside.md")), false);

const missingSelected: LoadedRecallIndexEntry = {
  ...loadedIndex.entries[0],
  fileName: "missing.md",
};
const missingLoad = await loadSelectedRecallEntriesFromStores([missingSelected], backend);
assert.equal(missingLoad.entries.length, 0);
assert.deepEqual(missingLoad.warnings, ["personalShared/missing.md: selected memory file is missing"]);

const readsBeforeDirectMaliciousLoad = reads.length;
const maliciousSelected: LoadedRecallIndexEntry = {
  ...loadedIndex.entries[0],
  fileName: "../outside.md",
};
const maliciousLoad = await loadSelectedRecallEntriesFromStores([maliciousSelected], backend);
assert.equal(maliciousLoad.entries.length, 0);
assert.equal(maliciousLoad.warnings.length, 1);
assert.equal(reads.length, readsBeforeDirectMaliciousLoad);
assert.equal(reads.includes(join("/tmp/pi-agent-memory-runtime", "outside.md")), false);

files.set(
  join(personalShared, "MEMORY.md"),
  `- [Fresh runtime](fresh-runtime.md) — fresh runtime recall`,
);
files.set(
  join(personalShared, "fresh-runtime.md"),
  `---\nname: fresh-runtime\ndescription: Fresh runtime recall\nmetadata: {}\n---\nFresh runtime body loaded after index reload.`,
);
const engine = new MemoryEngine();
const prepared = await prepareRecallRuntimeInjection({
  currentRuntime: {
    config: DEFAULT_MEMORY_CONFIG,
    stores,
    hostId: "host-a",
    projectId: "project-a",
    recallIndexEntries: loadedIndex.entries,
    recallWarnings: loadedIndex.warnings,
  },
  backend,
  engine,
  userPrompt: "use fresh runtime recall",
});
assert.equal(prepared.currentRuntime.recallIndexEntries.some((entry) => entry.fileName === "fresh-runtime.md"), true);
assert.equal(prepared.reminder.includes("Fresh runtime body loaded after index reload."), true);
assert.equal(engine.getRecallIndexEntries().some((entry) => entry.fileName === "fresh-runtime.md"), true);
assert.equal(engine.getRecallEntries().some((entry) => entry.fileName === "fresh-runtime.md"), true);

files.set(
  join(personalShared, "MEMORY.md"),
  [
    `- [Short commits](short-commits.md) — keep commit messages concise`,
    `- [Local API port](local-api-port.md) — localhost API runs on 4010`,
  ].join("\n"),
);
files.set(
  join(personalShared, "local-api-port.md"),
  `---\nname: local-api-port\ndescription: Local API port\nmetadata: {}\n---\nThe local API runs on http://localhost:4010.`,
);
const modelEngine = new MemoryEngine();
modelEngine.noteRuntimeState({
  cwd: "/repo",
  hostId: "host-a",
  projectFingerprint: "repo",
  projectId: "project-a",
  projectTrusted: true,
  sharedPortable: false,
  configSources: [],
  activeStorePaths: { personalShared, personalLocal },
  indexedRecallEntryCounts: {},
  recallWarnings: [],
  recall: DEFAULT_MEMORY_CONFIG.memory.recall,
  dream: DEFAULT_MEMORY_CONFIG.memory.dream,
  modelChains: DEFAULT_MEMORY_CONFIG.memory.modelChains,
  modelUsage: {},
});
const modelPrepared = await prepareRecallRuntimeInjection({
  currentRuntime: {
    config: {
      memory: {
        ...DEFAULT_MEMORY_CONFIG.memory,
        modelChains: {
          ...DEFAULT_MEMORY_CONFIG.memory.modelChains,
          recallSelection: ["test/selection"],
          recallSynthesis: ["test/synthesis"],
        },
      },
    },
    stores,
    hostId: "host-a",
    projectId: "project-a",
    recallIndexEntries: [],
    recallWarnings: [],
  },
  backend,
  engine: modelEngine,
  userPrompt: "localhost API",
  recallSelectionRunner: async () => ({ fileNames: ["local-api-port.md"], usedModelRef: "test/selection", usedSessionFallback: false }),
  recallSynthesisRunner: async (selected) => ({ text: `MODEL SYNTHESIS: ${selected.map((entry) => entry.fileName).join(",")}`, usedModelRef: "test/synthesis", usedSessionFallback: false }),
});
assert.equal(modelPrepared.reminder, "MODEL SYNTHESIS: local-api-port.md");
assert.deepEqual(modelEngine.getRecallDebug()?.selected, ["personalShared:local-api-port.md"]);
assert.equal(modelEngine.getRuntimeState()?.modelUsage.recallSelection?.usedModelRef, "test/selection");
assert.equal(modelEngine.getRuntimeState()?.modelUsage.recallSynthesis?.usedModelRef, "test/synthesis");

files.set(join(personalShared, "MEMORY.md"), `- [Secret existing](secret-existing.md) — secret-bearing synthesis safety\n`);
files.set(
  join(personalShared, "secret-existing.md"),
  `---\nname: secret-existing\ndescription: Public description with token=runtime-description-secret\nmetadata: {}\n---\nPublic context remains useful. api_key=runtime-existing-secret-value`,
);
let synthesisRunnerBody = "";
const secretPrepared = await prepareRecallRuntimeInjection({
  currentRuntime: {
    config: {
      memory: {
        ...DEFAULT_MEMORY_CONFIG.memory,
        modelChains: {
          ...DEFAULT_MEMORY_CONFIG.memory.modelChains,
          recallSynthesis: ["test/synthesis"],
        },
      },
    },
    stores,
    hostId: "host-a",
    projectId: "project-a",
    recallIndexEntries: [],
    recallWarnings: [],
  },
  backend,
  userPrompt: "secret-bearing synthesis safety",
  recallSynthesisRunner: async (selected) => {
    synthesisRunnerBody = selected[0].body;
    return { text: selected[0].body, usedModelRef: "test/synthesis", usedSessionFallback: false };
  },
});
assert.equal(synthesisRunnerBody.includes("runtime-existing-secret-value"), false);
assert.equal(synthesisRunnerBody.includes("runtime-description-secret"), false);
assert.equal(secretPrepared.reminder.includes("runtime-existing-secret-value"), false);
assert.equal(secretPrepared.reminder.includes("runtime-description-secret"), false);
assert.equal(secretPrepared.reminder.includes("[REDACTED_SECRET]"), true);
files.set(
  join(personalShared, "MEMORY.md"),
  [
    `- [Short commits](short-commits.md) — keep commit messages concise`,
    `- [Local API port](local-api-port.md) — localhost API runs on 4010`,
  ].join("\n"),
);

const fallbackEngine = new MemoryEngine();
fallbackEngine.noteRuntimeState({
  cwd: "/repo",
  hostId: "host-a",
  projectFingerprint: "repo",
  projectId: "project-a",
  projectTrusted: true,
  sharedPortable: false,
  configSources: [],
  activeStorePaths: { personalShared, personalLocal },
  indexedRecallEntryCounts: {},
  recallWarnings: [],
  recall: DEFAULT_MEMORY_CONFIG.memory.recall,
  dream: DEFAULT_MEMORY_CONFIG.memory.dream,
  modelChains: DEFAULT_MEMORY_CONFIG.memory.modelChains,
  modelUsage: {},
});
const fallbackPrepared = await prepareRecallRuntimeInjection({
  currentRuntime: {
    config: {
      memory: {
        ...DEFAULT_MEMORY_CONFIG.memory,
        modelChains: {
          ...DEFAULT_MEMORY_CONFIG.memory.modelChains,
          recallSelection: ["test/selection"],
        },
      },
    },
    stores,
    hostId: "host-a",
    projectId: "project-a",
    recallIndexEntries: [],
    recallWarnings: [],
  },
  backend,
  engine: fallbackEngine,
  userPrompt: "short commit",
  recallSelectionRunner: async () => {
    throw new Error("selection unavailable");
  },
});
assert.equal(fallbackPrepared.reminder.includes("Keep commit messages short"), true);
assert.equal(fallbackEngine.getRuntimeState()?.modelUsage.recallSelection?.fallback, true);
assert.equal(fallbackEngine.getRuntimeState()?.recallWarnings.some((warning) => warning.includes("selection unavailable")), true);

const degradedStores: ResolvedStorePaths = {
  personalShared: "/tmp/pi-agent-memory-degraded/shared",
  personalLocal: "/tmp/pi-agent-memory-degraded/local",
  sharedPortable: true,
};
const degradedBackend: MemoryBackend = {
  async readText(path) {
    if (path.startsWith(degradedStores.personalShared)) throw new Error("shared store unavailable");
    if (path === join(degradedStores.personalLocal, "MEMORY.md")) return "- [Local only](local-only.md) — local recall\n";
    if (path === join(degradedStores.personalLocal, "local-only.md")) return `---\nname: local-only\ndescription: Local only\nmetadata: {}\n---\nHost-local overlay still works.`;
    return null;
  },
  async writeText() {
    throw new Error("writeText should not be called");
  },
  async listMarkdownFiles() {
    throw new Error("listMarkdownFiles should not be called");
  },
  async archiveFile() {
    throw new Error("archiveFile should not be called");
  },
};
const degradedIndex = await loadRecallIndexFromStores(degradedStores, degradedBackend);
assert.equal(degradedIndex.entries.length, 1);
assert.equal(degradedIndex.entries[0].storeKey, "personalLocal");
assert.equal(degradedIndex.warnings.some((warning) => warning.includes("personalShared/MEMORY.md: failed to read index")), true);
const degradedPrepared = await prepareRecallRuntimeInjection({
  currentRuntime: {
    config: DEFAULT_MEMORY_CONFIG,
    stores: degradedStores,
    hostId: "host-a",
    projectId: "project-a",
    recallIndexEntries: [],
    recallWarnings: [],
  },
  backend: degradedBackend,
  userPrompt: "local recall",
});
assert.equal(degradedPrepared.reminder.includes("Host-local memory for host host-a"), true);
assert.equal(degradedPrepared.reminder.includes("Host-local overlay still works."), true);

console.log("runtime recall tests passed");
