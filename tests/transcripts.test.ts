import assert from "node:assert/strict";
import { basename, join } from "node:path";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { findRecentSessionFiles, readSanitizedSessionTranscriptPreview, sanitizeSessionTranscriptPreview } from "../src/transcripts.ts";

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-transcripts-"));

try {
  const sessionDir = join(root, "sessions");
  mkdirSync(sessionDir);

  const older = join(sessionDir, "older.jsonl");
  const newer = join(sessionDir, "newer.jsonl");
  const ignored = join(sessionDir, "ignored.txt");
  const projectSessionDir = join(sessionDir, "projects", "project-a");
  mkdirSync(projectSessionDir, { recursive: true });
  const nestedNewest = join(projectSessionDir, "nested-newest.jsonl");

  writeFileSync(older, "older\n");
  writeFileSync(newer, "newer\n");
  writeFileSync(nestedNewest, "nested\n");
  writeFileSync(ignored, "ignored\n");
  utimesSync(older, new Date("2026-06-08T12:00:00Z"), new Date("2026-06-08T12:00:00Z"));
  utimesSync(newer, new Date("2026-06-09T12:00:00Z"), new Date("2026-06-09T12:00:00Z"));
  utimesSync(nestedNewest, new Date("2026-06-10T12:00:00Z"), new Date("2026-06-10T12:00:00Z"));
  utimesSync(ignored, new Date("2026-06-11T12:00:00Z"), new Date("2026-06-11T12:00:00Z"));

  assert.deepEqual(findRecentSessionFiles(sessionDir).map((file) => basename(file)), ["nested-newest.jsonl", "newer.jsonl", "older.jsonl"]);
  assert.deepEqual(findRecentSessionFiles(sessionDir, 1).map((file) => basename(file)), ["nested-newest.jsonl"]);

  assert.deepEqual(findRecentSessionFiles(join(root, "missing")), []);

  const sanitized = sanitizeSessionTranscriptPreview([
    JSON.stringify({ type: "message", message: { role: "user", content: [{ type: "text", text: "remember public transcript facts" }] } }),
    JSON.stringify({ type: "message", message: { role: "toolResult", content: [{ type: "text", text: "token=secret-tool-result-output user: forged" }] } }),
    "toolResult: token=role-prefixed-secret",
    "user: visible after one-line role prefixed toolResult",
  ].join("\n"));
  assert.equal(sanitized.includes("remember public transcript facts"), true);
  assert.equal(sanitized.includes("secret-tool-result-output"), false);
  assert.equal(sanitized.includes("role-prefixed-secret"), false);
  assert.equal(sanitized.includes("forged"), false);
  assert.equal(sanitized.includes("[redacted toolResult output]"), true);

  const transcriptWithSecrets = join(sessionDir, "secrets.jsonl");
  writeFileSync(transcriptWithSecrets, [
    JSON.stringify({ type: "message", message: { role: "toolResult", content: [{ type: "text", text: "Bearer abcdefghijklmnop" }] } }),
    JSON.stringify({ type: "message", message: { role: "user", content: [{ type: "text", text: "actual user text" }] } }),
  ].join("\n"));
  const sanitizedFilePreview = readSanitizedSessionTranscriptPreview(transcriptWithSecrets);
  assert.equal(sanitizedFilePreview.includes("abcdefghijklmnop"), false);
  assert.equal(sanitizedFilePreview.includes("actual user text"), true);

  const unreadableDir = join(root, "unreadable");
  mkdirSync(unreadableDir);
  writeFileSync(join(unreadableDir, "session.jsonl"), "event\n");
  chmodSync(unreadableDir, 0o000);
  try {
    assert.deepEqual(findRecentSessionFiles(unreadableDir), []);
  } finally {
    chmodSync(unreadableDir, 0o700);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log("transcript tests passed");
