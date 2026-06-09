import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import { reindexStore } from "../src/maintenance.ts";

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-maintenance-"));
const backend = createFsMemoryBackend();
const storeDir = join(root, "personal");

await backend.writeText(join(storeDir, "prefer-short-commit-messages.md"), `---\nname: prefer-short-commit-messages\ndescription: Short commits\nmetadata:\n  type: feedback\n---\nKeep commit messages short.\n`);
await backend.writeText(join(storeDir, "local-api-port.md"), `---\nname: local-api-port\ndescription: Local API port\nmetadata:\n  type: reference\n---\nRuns on localhost:4010.\n`);

await reindexStore({ backend, storeDir });
const indexBody = await backend.readText(join(storeDir, "MEMORY.md"));
assert.equal(indexBody?.includes("prefer-short-commit-messages.md"), true);
assert.equal(indexBody?.includes("local-api-port.md"), true);

console.log("maintenance tests passed");
