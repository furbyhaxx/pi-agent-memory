import { link, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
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

function assertSafeArchivePathComponent(componentName: string, value: string): void {
  if (value.length === 0 || value === "." || value === ".." || value.includes("\0") || posix.basename(value) !== value || win32.basename(value) !== value) {
    throw new Error(`Invalid archive ${componentName}: ${value}`);
  }
}

function assertSafeArchiveFileName(fileName: string): void {
  assertSafeArchivePathComponent("fileName", fileName);
}

async function linkUniqueArchiveTarget(sourcePath: string, archiveDir: string, archiveName: string): Promise<string> {
  const extension = ".md";
  const stem = archiveName.endsWith(extension) ? archiveName.slice(0, -extension.length) : archiveName;
  for (let collisionIndex = 0; ; collisionIndex++) {
    const candidate = collisionIndex === 0 ? archiveName : `${stem}__${collisionIndex}${extension}`;
    try {
      await link(sourcePath, join(archiveDir, candidate));
      return candidate;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EEXIST") continue;
      throw error;
    }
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
      assertSafeArchivePathComponent("archiveStamp", archiveStamp);
      const archiveDir = join(storeDir, ".archive");
      await mkdir(archiveDir, { recursive: true });
      const sourcePath = join(storeDir, fileName);
      await linkUniqueArchiveTarget(sourcePath, archiveDir, `${fileName.replace(/\.md$/, "")}__${archiveStamp}.md`);
      await unlink(sourcePath);
    },
  };
}
