import { join, posix, win32 } from "node:path";
import type { MemoryBackend } from "./backend.ts";
import { parseMemoryIndex, renderMemoryFile, renderMemoryIndex, type MemoryRecord } from "./memory-files.ts";

export interface PersistenceCandidate {
  fileName: string;
  title: string;
  description: string;
  body: string;
  metadata: Record<string, string>;
  confidence: number;
}

export function shouldUseHostLocalStore(body: string): boolean {
  return /(localhost|127\.0\.0\.1|\/Users\/|[A-Z]:\\)/i.test(body);
}

export async function applyPersistenceDecisions(args: {
  backend: MemoryBackend;
  storeDir: string;
  archiveStamp: string;
  candidates: PersistenceCandidate[];
}): Promise<{ created: number; updated: number; skipped: number }> {
  let created = 0;
  let updated = 0;
  let skipped = 0;

  const indexPath = join(args.storeDir, "MEMORY.md");
  const existingIndex = await args.backend.readText(indexPath);
  const entries = existingIndex ? parseMemoryIndex(existingIndex) : [];
  const byFile = new Map(entries.map((entry) => [entry.fileName, entry]));
  const byTitle = new Map(entries.map((entry) => [entry.title, entry]));

  for (const candidate of args.candidates) {
    if (candidate.confidence < 0.8 || looksSecret(candidate.body)) {
      skipped++;
      continue;
    }

    assertSafeCandidateFileName(candidate.fileName);

    const metadata = { ...candidate.metadata };
    if (!Object.hasOwn(metadata, "portability")) {
      metadata.portability = shouldUseHostLocalStore(candidate.body) ? "host-local" : "shared";
    }

    const record: MemoryRecord = {
      name: candidate.fileName.replace(/\.md$/, ""),
      description: candidate.description,
      metadata,
      body: candidate.body,
    };

    const superseded = byTitle.get(candidate.title);
    if (superseded && superseded.fileName !== candidate.fileName) {
      await args.backend.archiveFile({ storeDir: args.storeDir, fileName: superseded.fileName, archiveStamp: args.archiveStamp });
      byFile.delete(superseded.fileName);
    }

    const memoryPath = join(args.storeDir, candidate.fileName);
    const existing = await args.backend.readText(memoryPath);
    await args.backend.writeText(memoryPath, renderMemoryFile(record));

    const indexEntry = {
      title: candidate.title,
      fileName: candidate.fileName,
      hook: candidate.description,
    };
    byFile.set(candidate.fileName, indexEntry);
    byTitle.set(candidate.title, indexEntry);

    if (existing !== null) updated++;
    else created++;
  }

  const renderedIndex = renderMemoryIndex([...byFile.values()].sort((a, b) => a.fileName.localeCompare(b.fileName)));
  await args.backend.writeText(indexPath, renderedIndex);

  return { created, updated, skipped };
}

function assertSafeCandidateFileName(fileName: string): void {
  if (fileName.length === 0 || fileName === "." || fileName === ".." || fileName.includes("\0") || posix.basename(fileName) !== fileName || win32.basename(fileName) !== fileName) {
    throw new Error(`Invalid candidate fileName: ${fileName}`);
  }
}

function looksSecret(body: string): boolean {
  return /(api[_-]?key|token|secret|sk-[a-z0-9]+)/i.test(body);
}
