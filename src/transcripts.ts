import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface TranscriptDiscoveryLimits {
  maxDepth?: number;
  maxEntries?: number;
  maxCandidates?: number;
}

const DEFAULT_MAX_TRANSCRIPT_DEPTH = 8;
const DEFAULT_MAX_TRANSCRIPT_ENTRIES = 5_000;

export function findRecentSessionFiles(sessionDir: string, maxFiles = 5, limits: TranscriptDiscoveryLimits = {}): string[] {
  if (maxFiles <= 0) return [];
  const found: Array<{ path: string; mtimeMs: number }> = [];
  collectJsonlFiles(sessionDir, found, {
    depth: 0,
    maxDepth: Math.max(0, limits.maxDepth ?? DEFAULT_MAX_TRANSCRIPT_DEPTH),
    maxEntries: Math.max(0, limits.maxEntries ?? DEFAULT_MAX_TRANSCRIPT_ENTRIES),
    maxCandidates: Math.max(0, limits.maxCandidates ?? Math.max(maxFiles * 20, maxFiles)),
    entriesVisited: { count: 0 },
  });
  return found
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, maxFiles)
    .map((item) => item.path);
}

export function readSessionTranscriptPreview(path: string, maxLines = 80): string {
  return readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).slice(-maxLines).join("\n");
}

export function readSanitizedSessionTranscriptPreview(path: string, maxLines = 80): string {
  return sanitizeSessionTranscriptPreview(readSessionTranscriptPreview(path, maxLines));
}

export function sanitizeSessionTranscriptPreview(preview: string): string {
  return preview
    .split(/\r?\n/)
    .map((line) => sanitizeTranscriptLine(line))
    .join("\n")
    .trim();
}

function sanitizeTranscriptLine(line: string): string {
  try {
    return JSON.stringify(sanitizeTranscriptValue(JSON.parse(line)));
  } catch {
    return sanitizeRolePrefixedText(redactSecrets(line));
  }
}

function sanitizeTranscriptValue(value: unknown): unknown {
  if (typeof value === "string") return redactSecrets(value);
  if (!isRecord(value)) {
    if (Array.isArray(value)) return value.map((item) => sanitizeTranscriptValue(item));
    return value;
  }

  const role = typeof value.role === "string" ? canonicalRoleLabel(value.role) : undefined;
  const redactedRole = role ? toolOutputRoleLabel(role) : null;
  if (redactedRole) {
    return {
      role,
      content: `[redacted ${redactedRole} output]`,
      ...(typeof value.timestamp === "number" || typeof value.timestamp === "string" ? { timestamp: value.timestamp } : {}),
    };
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    sanitized[key] = sanitizeTranscriptValue(child);
  }
  return sanitized;
}

function sanitizeRolePrefixedText(text: string): string {
  const prefixed = rolePrefixedLine(text);
  if (!prefixed) return text;
  const redactedRole = toolOutputRoleLabel(prefixed.role);
  return redactedRole ? `${redactedRole}: [redacted ${redactedRole} output]` : `${prefixed.role}: ${redactSecrets(prefixed.text)}`;
}

function rolePrefixedLine(line: string): { role: string; text: string } | null {
  const match = line.match(/^\s*(user|assistant|toolResult|tool|system|developer|function)\s*:\s*(.*)$/i);
  return match ? { role: canonicalRoleLabel(match[1]), text: match[2] } : null;
}

function canonicalRoleLabel(role: string): string {
  return role.toLowerCase() === "toolresult" ? "toolResult" : role.toLowerCase();
}

function toolOutputRoleLabel(role: string): string | null {
  const normalized = role.toLowerCase();
  if (normalized === "toolresult") return "toolResult";
  return normalized === "tool" || normalized === "function" ? normalized : null;
}

function redactSecrets(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED_SECRET]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]{10,}\b/gi, "Bearer [REDACTED_SECRET]")
    .replace(/\b(?:sk|pk|ghp|github_pat|xox[baprs]|glpat|ya29|AIza)[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_SECRET]")
    .replace(/\b(api[_\s-]?key|token|secret|password|passwd|credential|client[_\s-]?secret|access[_\s-]?token|refresh[_\s-]?token)\b\s*(?:is|:|=|=>)\s*["']?[^\s"'`,;]{6,}/gi, "$1=[REDACTED_SECRET]")
    .replace(/\b(api[_\s-]?key|token|secret|password|passwd|credential|client[_\s-]?secret|access[_\s-]?token|refresh[_\s-]?token)\b\s+["']?[A-Za-z0-9_./+=-]{10,}\b/gi, "$1 [REDACTED_SECRET]");
}

function collectJsonlFiles(dir: string, found: Array<{ path: string; mtimeMs: number }>, limits: {
  depth: number;
  maxDepth: number;
  maxEntries: number;
  maxCandidates: number;
  entriesVisited: { count: number };
}): void {
  if (found.length >= limits.maxCandidates || limits.entriesVisited.count >= limits.maxEntries) return;

  let entries: string[];
  try {
    entries = readdirSync(dir).sort((a, b) => a.localeCompare(b));
  } catch {
    return;
  }

  for (const entry of entries) {
    if (found.length >= limits.maxCandidates || limits.entriesVisited.count >= limits.maxEntries) return;
    limits.entriesVisited.count++;

    const path = join(dir, entry);
    let stat;
    try {
      stat = lstatSync(path);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      if (limits.depth < limits.maxDepth) {
        collectJsonlFiles(path, found, { ...limits, depth: limits.depth + 1 });
      }
      continue;
    }
    if (stat.isFile() && entry.endsWith(".jsonl")) {
      found.push({ path, mtimeMs: stat.mtimeMs });
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
