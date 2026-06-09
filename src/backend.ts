import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface MemoryBackend {
  readText(path: string): Promise<string | null>;
  writeText(path: string, contents: string): Promise<void>;
  listMarkdownFiles(dir: string): Promise<string[]>;
  archiveFile(args: { storeDir: string; fileName: string; archiveStamp: string }): Promise<void>;
}

export function createFsMemoryBackend(): MemoryBackend {
  return {
    async readText(path) {
      try {
        return await readFile(path, "utf8");
      } catch {
        return null;
      }
    },
    async writeText(path, contents) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents, "utf8");
    },
    async listMarkdownFiles(dir) {
      try {
        return (await readdir(dir)).filter((file) => file.endsWith(".md") || file === "MEMORY.md");
      } catch {
        return [];
      }
    },
    async archiveFile({ storeDir, fileName, archiveStamp }) {
      const archiveDir = join(storeDir, ".archive");
      await mkdir(archiveDir, { recursive: true });
      const archiveName = `${fileName.replace(/\.md$/, "")}__${archiveStamp}.md`;
      await rename(join(storeDir, fileName), join(archiveDir, archiveName));
    },
  };
}
