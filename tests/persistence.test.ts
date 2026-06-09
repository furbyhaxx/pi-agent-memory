import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import { applyPersistenceDecisions, shouldUseHostLocalStore } from "../src/persistence.ts";

assert.equal(shouldUseHostLocalStore("Local API runs on http://localhost:4010 on this machine."), true);
assert.equal(shouldUseHostLocalStore("User prefers short commit messages."), false);

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-persist-"));
const backend = createFsMemoryBackend();
const storeDir = join(root, "personal");

const result = await applyPersistenceDecisions({
  backend,
  storeDir,
  archiveStamp: "2026-06-09T12-00-00Z",
  candidates: [
    {
      fileName: "prefer-short-commit-messages.md",
      title: "Short commits",
      description: "User prefers short commit messages",
      body: "Keep commit messages short and concrete.",
      metadata: {
        type: "feedback",
        scope: "personal",
        portability: "shared",
      },
      confidence: 0.95,
    },
    {
      fileName: "api-token.md",
      title: "API token",
      description: "Secret token",
      body: "Token is sk-live-secret",
      metadata: {
        type: "reference",
        scope: "personal",
        portability: "shared",
      },
      confidence: 0.99,
    },
  ],
});

assert.equal(result.created, 1);
assert.equal(result.skipped, 1);
const memoryBody = await backend.readText(join(storeDir, "prefer-short-commit-messages.md"));
assert.equal(memoryBody?.includes("Keep commit messages short and concrete."), true);
const indexBody = await backend.readText(join(storeDir, "MEMORY.md"));
assert.equal(indexBody?.includes("prefer-short-commit-messages.md"), true);

console.log("persistence tests passed");
