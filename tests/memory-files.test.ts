import assert from "node:assert/strict";
import {
  parseMemoryFile,
  renderMemoryFile,
  parseMemoryIndex,
  parseMemoryIndexWithWarnings,
  renderMemoryIndex,
  isSafeMemoryFileName,
} from "../src/memory-files.ts";

const sample = `---
name: prefer-short-commit-messages
description: User prefers short commit messages
metadata:
  type: feedback
  scope: personal
  portability: shared
---
Keep commit messages short and concrete.

**Why:** The user scans git history quickly.
**How to apply:** Prefer one-line conventional commits.`;

const parsed = parseMemoryFile(sample);
assert.equal(parsed.name, "prefer-short-commit-messages");
assert.equal(parsed.description, "User prefers short commit messages");
assert.equal(parsed.metadata.type, "feedback");
assert.equal(parsed.body.includes("**Why:**"), true);
assert.equal(renderMemoryFile(parsed).includes("name: prefer-short-commit-messages"), true);

const index = parseMemoryIndex(`- [Short commits](prefer-short-commit-messages.md) — keep messages concise\n`);
assert.deepEqual(index, [
  {
    title: "Short commits",
    fileName: "prefer-short-commit-messages.md",
    hook: "keep messages concise",
  },
]);
assert.equal(renderMemoryIndex(index), `- [Short commits](prefer-short-commit-messages.md) — keep messages concise\n`);
assert.equal(
  renderMemoryIndex([
    {
      title: "Bad ](evil.md)\n- corrupt",
      fileName: "safe.md",
      hook: "hook line one\r\n- fake entry",
    },
  ]),
  `- [Bad \\]\\(evil.md\\) - corrupt](safe.md) — hook line one - fake entry\n`,
);
assert.equal(parseMemoryIndex(renderMemoryIndex([{ title: "Bad ](evil.md)\n- corrupt", fileName: "safe.md", hook: "hook\nnext" }]))[0].fileName, "safe.md");

const tolerantIndex = parseMemoryIndexWithWarnings([
  `- [Good](good-memory.md) — safe hook`,
  `not a valid index line`,
  `- [Traversal](../evil.md) — path traversal`,
  `- [Backslash](..\\evil.md) — windows traversal`,
  `- [Absolute](/tmp/evil.md) — absolute path`,
].join("\n"));
assert.deepEqual(tolerantIndex.entries, [
  {
    title: "Good",
    fileName: "good-memory.md",
    hook: "safe hook",
  },
]);
assert.equal(tolerantIndex.warnings.length, 4);
assert.throws(
  () => parseMemoryIndex(`not valid\n- [Good](good-memory.md) — safe hook\n`),
  /Invalid MEMORY\.md line 1: Invalid MEMORY\.md line format: not valid/,
);
assert.throws(
  () => parseMemoryIndex(`- [Traversal](../evil.md) — path traversal\n`),
  /Invalid MEMORY\.md line 1: Invalid memory file link target: \.\.\/evil\.md/,
);
assert.equal(isSafeMemoryFileName("good-memory.md"), true);
assert.equal(isSafeMemoryFileName("../evil.md"), false);
assert.equal(isSafeMemoryFileName("..\\evil.md"), false);
assert.equal(isSafeMemoryFileName("/tmp/evil.md"), false);
assert.equal(isSafeMemoryFileName("MEMORY.md"), false);

console.log("memory-file tests passed");
