import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-backend-"));
const backend = createFsMemoryBackend();

await backend.writeText(join(root, "personal", "MEMORY.md"), "- [Seed](seed.md) — seed\n");
await backend.writeText(join(root, "personal", "seed.md"), "seed body\n");

assert.equal(await backend.readText(join(root, "personal", "MEMORY.md")), "- [Seed](seed.md) — seed\n");
assert.deepEqual((await backend.listMarkdownFiles(join(root, "personal"))).sort(), ["MEMORY.md", "seed.md"]);

await backend.archiveFile({
  storeDir: join(root, "personal"),
  fileName: "seed.md",
  archiveStamp: "2026-06-09T12-00-00Z",
});

const archived = await backend.listMarkdownFiles(join(root, "personal", ".archive"));
assert.equal(archived.length, 1);
assert.equal(archived[0].includes("seed__2026-06-09T12-00-00Z.md"), true);

console.log("backend tests passed");
