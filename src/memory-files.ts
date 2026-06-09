import matter from "gray-matter";

export interface MemoryRecord {
  name: string;
  description: string;
  metadata: Record<string, string>;
  body: string;
}

export interface MemoryIndexEntry {
  title: string;
  fileName: string;
  hook: string;
}

export function parseMemoryFile(contents: string): MemoryRecord {
  const parsed = matter(contents);
  const data = parsed.data as Record<string, unknown>;
  return {
    name: String(data.name || ""),
    description: String(data.description || ""),
    metadata: Object.fromEntries(
      Object.entries((data.metadata ?? {}) as Record<string, unknown>).map(([key, value]) => [key, String(value)]),
    ),
    body: parsed.content.trim(),
  };
}

export function renderMemoryFile(record: MemoryRecord): string {
  return matter.stringify(`${record.body.trim()}\n`, {
    name: record.name,
    description: record.description,
    metadata: record.metadata,
  });
}

export function parseMemoryIndex(contents: string): MemoryIndexEntry[] {
  return contents
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^- \[(.+?)\]\((.+?)\) — (.+)$/);
      if (!match) {
        throw new Error(`Invalid MEMORY.md line: ${line}`);
      }
      return {
        title: match[1],
        fileName: match[2],
        hook: match[3],
      };
    });
}

export function renderMemoryIndex(entries: MemoryIndexEntry[]): string {
  return `${entries.map((entry) => `- [${entry.title}](${entry.fileName}) — ${entry.hook}`).join("\n")}\n`;
}
