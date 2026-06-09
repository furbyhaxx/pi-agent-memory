import assert from "node:assert/strict";
import { join } from "node:path";
import type { MemoryBackend } from "../src/backend.ts";
import { DEFAULT_MEMORY_CONFIG } from "../src/config.ts";
import { MemoryEngine } from "../src/engine.ts";
import {
  loadRecallIndexFromStores,
  loadSelectedRecallEntriesFromStores,
  prepareRecallRuntimeInjection,
  type LoadedRecallIndexEntry,
} from "../src/index.ts";
import type { ResolvedStorePaths } from "../src/stores.ts";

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

console.log("runtime recall tests passed");
