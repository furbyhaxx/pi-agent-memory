import assert from "node:assert/strict";
import { join } from "node:path";
import type { MemoryBackend } from "../src/backend.ts";
import {
  loadRecallIndexFromStores,
  loadSelectedRecallEntriesFromStores,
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

console.log("runtime recall tests passed");
