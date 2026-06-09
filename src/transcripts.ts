import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export function findRecentSessionFiles(sessionDir: string, maxFiles = 5): string[] {
  const found: Array<{ path: string; mtimeMs: number }> = [];
  collectJsonlFiles(sessionDir, found);
  return found
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, maxFiles)
    .map((item) => item.path);
}

export function readSessionTranscriptPreview(path: string, maxLines = 80): string {
  return readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).slice(-maxLines).join("\n");
}

function collectJsonlFiles(dir: string, found: Array<{ path: string; mtimeMs: number }>): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }

  for (const entry of entries) {
    const path = join(dir, entry);
    let stat;
    try {
      stat = statSync(path);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      collectJsonlFiles(path, found);
      continue;
    }
    if (stat.isFile() && entry.endsWith(".jsonl")) {
      found.push({ path, mtimeMs: stat.mtimeMs });
    }
  }
}
