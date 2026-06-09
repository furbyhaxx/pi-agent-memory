import { join } from "node:path";
import type { MemoryBackend } from "./backend.ts";
import { parseMemoryFile, renderMemoryIndex, type MemoryIndexEntry } from "./memory-files.ts";

export async function reindexStore(args: { backend: MemoryBackend; storeDir: string }): Promise<void> {
  const files = (await args.backend.listMarkdownFiles(args.storeDir))
    .filter((file) => file.endsWith(".md") && file !== "MEMORY.md")
    .sort();
  const entries: MemoryIndexEntry[] = [];
  for (const file of files) {
    const contents = await args.backend.readText(join(args.storeDir, file));
    if (!contents) continue;
    const record = parseMemoryFile(contents);
    entries.push({ title: record.description, fileName: file, hook: record.description });
  }
  await args.backend.writeText(join(args.storeDir, "MEMORY.md"), renderMemoryIndex(entries));
}
