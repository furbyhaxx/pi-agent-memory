import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export function findRecentSessionFiles(sessionDir: string, maxFiles = 5): string[] {
  let files: string[];
  try {
    files = readdirSync(sessionDir);
  } catch {
    return [];
  }

  return files
    .filter((file) => file.endsWith(".jsonl"))
    .map((file) => ({ file, mtimeMs: statSync(join(sessionDir, file)).mtimeMs }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, maxFiles)
    .map((item) => join(sessionDir, item.file));
}

export function readSessionTranscriptPreview(path: string, maxLines = 80): string {
  return readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).slice(-maxLines).join("\n");
}
