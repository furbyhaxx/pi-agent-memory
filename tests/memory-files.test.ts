import assert from "node:assert/strict";
import {
  parseMemoryFile,
  renderMemoryFile,
  parseMemoryIndex,
  renderMemoryIndex,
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

console.log("memory-file tests passed");
