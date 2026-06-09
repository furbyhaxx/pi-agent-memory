import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-backend-"));
const backend = createFsMemoryBackend();

await backend.writeText(join(root, "personal", "MEMORY.md"), "- [Seed](seed.md) — seed\n");
await backend.writeText(join(root, "personal", "seed.md"), "seed body\n");
mkdirSync(join(root, "empty-dir"));

assert.equal(await backend.readText(join(root, "personal", "MEMORY.md")), "- [Seed](seed.md) — seed\n");
assert.equal(await backend.readText(join(root, "missing.md")), null);
await assert.rejects(() => backend.readText(join(root, "empty-dir")), /EISDIR|illegal operation on a directory/);

assert.deepEqual((await backend.listMarkdownFiles(join(root, "personal"))).sort(), ["MEMORY.md", "seed.md"]);
assert.deepEqual(await backend.listMarkdownFiles(join(root, "missing-dir")), []);
assert.deepEqual(await backend.listMarkdownFiles(join(root, "personal", "seed.md")), []);
await assert.rejects(() => backend.listMarkdownFiles(join(root, "a".repeat(5000))), /ENAMETOOLONG|name too long/);

await assert.rejects(
  () => backend.archiveFile({
    storeDir: join(root, "personal"),
    fileName: "../seed.md",
    archiveStamp: "2026-06-09T12-00-00Z",
  }),
  /Invalid archive fileName/,
);
await assert.rejects(
  () => backend.archiveFile({
    storeDir: join(root, "personal"),
    fileName: "nested/seed.md",
    archiveStamp: "2026-06-09T12-00-00Z",
  }),
  /Invalid archive fileName/,
);
await assert.rejects(
  () => backend.archiveFile({
    storeDir: join(root, "personal"),
    fileName: "nested\\seed.md",
    archiveStamp: "2026-06-09T12-00-00Z",
  }),
  /Invalid archive fileName/,
);
await assert.rejects(
  () => backend.archiveFile({
    storeDir: join(root, "personal"),
    fileName: "seed.md",
    archiveStamp: "../escape",
  }),
  /Invalid archive archiveStamp/,
);
await assert.rejects(
  () => backend.archiveFile({
    storeDir: join(root, "personal"),
    fileName: "seed.md",
    archiveStamp: "nested/stamp",
  }),
  /Invalid archive archiveStamp/,
);
await assert.rejects(
  () => backend.archiveFile({
    storeDir: join(root, "personal"),
    fileName: "seed.md",
    archiveStamp: "nested\\stamp",
  }),
  /Invalid archive archiveStamp/,
);

await backend.archiveFile({
  storeDir: join(root, "personal"),
  fileName: "seed.md",
  archiveStamp: "2026-06-09T12-00-00Z",
});

let archived = await backend.listMarkdownFiles(join(root, "personal", ".archive"));
assert.equal(archived.length, 1);
assert.equal(archived[0].includes("seed__2026-06-09T12-00-00Z.md"), true);
assert.equal(await backend.readText(join(root, "personal", ".archive", "seed__2026-06-09T12-00-00Z.md")), "seed body\n");

await backend.writeText(join(root, "personal", "seed.md"), "second seed body\n");
await backend.archiveFile({
  storeDir: join(root, "personal"),
  fileName: "seed.md",
  archiveStamp: "2026-06-09T12-00-00Z",
});
archived = (await backend.listMarkdownFiles(join(root, "personal", ".archive"))).sort();
assert.deepEqual(archived, ["seed__2026-06-09T12-00-00Z.md", "seed__2026-06-09T12-00-00Z__1.md"]);
assert.equal(await backend.readText(join(root, "personal", ".archive", "seed__2026-06-09T12-00-00Z.md")), "seed body\n");
assert.equal(await backend.readText(join(root, "personal", ".archive", "seed__2026-06-09T12-00-00Z__1.md")), "second seed body\n");
assert.equal(await backend.readText(join(root, "personal", "seed.md")), null);

const fallbackBackend = createFsMemoryBackend({
  archiveOps: {
    async link() {
      const error = new Error("hard links unavailable") as NodeJS.ErrnoException;
      error.code = "EXDEV";
      throw error;
    },
  },
});
await fallbackBackend.writeText(join(root, "fallback", "portable.md"), "portable archive body\n");
await fallbackBackend.archiveFile({
  storeDir: join(root, "fallback"),
  fileName: "portable.md",
  archiveStamp: "2026-06-09T12-10-00Z",
});
assert.equal(await fallbackBackend.readText(join(root, "fallback", "portable.md")), null);
assert.equal(await fallbackBackend.readText(join(root, "fallback", ".archive", "portable__2026-06-09T12-10-00Z.md")), "portable archive body\n");

console.log("backend tests passed");
