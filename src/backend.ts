import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join, posix, win32 } from "node:path";

export interface MemoryBackend {
  readText(path: string): Promise<string | null>;
  writeText(path: string, contents: string): Promise<void>;
  listMarkdownFiles(dir: string): Promise<string[]>;
  archiveFile(args: { storeDir: string; fileName: string; archiveStamp: string }): Promise<void>;
}

function isMissingPathError(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}

function assertSafeArchiveFileName(fileName: string): void {
  if (fileName.length === 0 || fileName === "." || fileName === ".." || posix.basename(fileName) !== fileName || win32.basename(fileName) !== fileName) {
    throw new Error(`Invalid archive fileName: ${fileName}`);
  }
}

export function createFsMemoryBackend(): MemoryBackend {
  return {
    async readText(path) {
      try {
        return await readFile(path, "utf8");
      } catch (error) {
        if (isMissingPathError(error)) {
          return null;
        }
        throw error;
      }
    },
    async writeText(path, contents) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents, "utf8");
    },
    async listMarkdownFiles(dir) {
      try {
        return (await readdir(dir)).filter((file) => file.endsWith(".md") || file === "MEMORY.md");
      } catch (error) {
        if (isMissingPathError(error)) {
          return [];
        }
        throw error;
      }
    },
    async archiveFile({ storeDir, fileName, archiveStamp }) {
      assertSafeArchiveFileName(fileName);
      const archiveDir = join(storeDir, ".archive");
      await mkdir(archiveDir, { recursive: true });
      const archiveName = `${fileName.replace(/\.md$/, "")}__${archiveStamp}.md`;
      await rename(join(storeDir, fileName), join(archiveDir, archiveName));
    },
  };
}
