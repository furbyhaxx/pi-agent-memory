import { posix, win32 } from "node:path";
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

export interface MemoryIndexWarning {
  lineNumber: number;
  line: string;
  reason: string;
}

export interface ParsedMemoryIndex {
  entries: MemoryIndexEntry[];
  warnings: MemoryIndexWarning[];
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
  const entries: MemoryIndexEntry[] = [];
  contents.split(/\r?\n/).forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) return;
    const lineNumber = index + 1;
    const parsed = parseMemoryIndexLine(line);
    if ("reason" in parsed) throw new Error(`Invalid MEMORY.md line ${lineNumber}: ${parsed.reason}: ${line}`);
    entries.push(parsed.entry);
  });
  return entries;
}

export function parseMemoryIndexWithWarnings(contents: string): ParsedMemoryIndex {
  const entries: MemoryIndexEntry[] = [];
  const warnings: MemoryIndexWarning[] = [];
  contents.split(/\r?\n/).forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) return;
    const lineNumber = index + 1;
    const parsed = parseMemoryIndexLine(line);
    if ("reason" in parsed) {
      warnings.push({ lineNumber, line, reason: parsed.reason });
      return;
    }
    entries.push(parsed.entry);
  });
  return { entries, warnings };
}

function parseMemoryIndexLine(line: string): { entry: MemoryIndexEntry } | { reason: string } {
  const match = line.match(/^- \[(.+?)\]\((.+?)\) — (.+)$/);
  if (!match) return { reason: "Invalid MEMORY.md line format" };

  const fileName = match[2];
  if (!isSafeMemoryFileName(fileName)) return { reason: `Invalid memory file link target: ${fileName}` };

  return {
    entry: {
      title: match[1],
      fileName,
      hook: match[3],
    },
  };
}

export function isSafeMemoryFileName(fileName: string): boolean {
  return (
    fileName.length > 0 &&
    fileName === fileName.trim() &&
    fileName !== "." &&
    fileName !== ".." &&
    fileName !== "MEMORY.md" &&
    fileName.endsWith(".md") &&
    !fileName.includes("\0") &&
    posix.basename(fileName) === fileName &&
    win32.basename(fileName) === fileName
  );
}

export function renderMemoryIndex(entries: MemoryIndexEntry[]): string {
  return `${entries.map((entry) => {
    const title = escapeMemoryIndexText(singleLineMemoryIndexText(entry.title) || entry.fileName.replace(/\.md$/, ""));
    const hook = singleLineMemoryIndexText(entry.hook) || title;
    return `- [${title}](${entry.fileName}) — ${hook}`;
  }).join("\n")}\n`;
}

function singleLineMemoryIndexText(value: string): string {
  return value
    .replace(/[\0-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, " ")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeMemoryIndexText(value: string): string {
  return value.replace(/([\\[\]()])/g, "\\$1");
}
