import { join } from "node:path";
import type { MemoryBackend } from "./backend.ts";
import { isSafeMemoryFileName, parseMemoryFile, parseMemoryIndexWithWarnings, renderMemoryIndex, type MemoryIndexEntry } from "./memory-files.ts";
import type { MemoryStoreKey } from "./engine.ts";
import { listActiveStores, type ResolvedStorePaths } from "./stores.ts";
import { touchStoreMaintenance } from "./store-metadata.ts";
import { withStoreMutationLock } from "./store-lock.ts";
import type { StalenessVerifier } from "./dream.ts";
import { sanitizeMemoryTextForModelPrompt } from "./persistence.ts";

export interface ReindexStoreResult {
  entriesWritten: number;
  warnings: string[];
}

export interface ArchiveDuplicateTitleMemoriesResult {
  archivedFiles: string[];
  warnings: string[];
}

export interface ActiveStoreMaintenanceResult {
  storeKey: MemoryStoreKey;
  storePath: string;
  entriesWritten: number;
  archivedFiles: string[];
  warnings: string[];
}

export interface ActiveStoresMaintenanceResult {
  maintenanceAt: string;
  results: ActiveStoreMaintenanceResult[];
}

export async function reindexStore(args: { backend: MemoryBackend; storeDir: string }): Promise<ReindexStoreResult> {
  return withStoreMutationLock(args.storeDir, () => reindexStoreUnlocked(args));
}

async function reindexStoreUnlocked(args: { backend: MemoryBackend; storeDir: string }): Promise<ReindexStoreResult> {
  const warnings: string[] = [];
  const existingTitleByFile = await existingIndexTitlesByFile(args.backend, args.storeDir, warnings);
  const files = (await args.backend.listMarkdownFiles(args.storeDir))
    .filter((file) => file.endsWith(".md") && file !== "MEMORY.md" && isSafeMemoryFileName(file))
    .sort();
  const entries: MemoryIndexEntry[] = [];
  for (const file of files) {
    let contents: string | null;
    try {
      contents = await args.backend.readText(join(args.storeDir, file));
    } catch (error) {
      warnings.push(`${file}: failed to read memory file: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!contents) continue;
    try {
      const record = parseMemoryFile(contents);
      const title = memoryTitle(record, file, existingTitleByFile.get(file));
      entries.push({ title, fileName: file, hook: record.description || title });
    } catch (error) {
      warnings.push(`${file}: failed to parse memory file: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  await args.backend.writeText(join(args.storeDir, "MEMORY.md"), renderMemoryIndex(entries));
  return { entriesWritten: entries.length, warnings };
}

export async function reindexActiveStores(args: {
  backend: MemoryBackend;
  stores: ResolvedStorePaths;
  hostId: string;
  projectId?: string;
  now?: () => number;
}): Promise<ActiveStoresMaintenanceResult> {
  const maintenanceAt = new Date((args.now ?? Date.now)()).toISOString();
  const results: ActiveStoreMaintenanceResult[] = [];
  for (const store of listActiveStores(args.stores)) {
    const warnings: string[] = [];
    let entriesWritten = 0;
    try {
      const reindexed = await reindexStore({ backend: args.backend, storeDir: store.path });
      entriesWritten = reindexed.entriesWritten;
      warnings.push(...reindexed.warnings);
      try {
        const touched = await touchStoreMaintenance({
          backend: args.backend,
          storeDir: store.path,
          context: { storeKey: store.key, hostId: args.hostId, projectId: args.projectId, sharedPortable: args.stores.sharedPortable },
          at: maintenanceAt,
        });
        warnings.push(...touched.warnings);
      } catch (error) {
        warnings.push(`failed to update store metadata: ${error instanceof Error ? error.message : String(error)}`);
      }
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
    }
    results.push({
      storeKey: store.key,
      storePath: store.path,
      entriesWritten,
      archivedFiles: [],
      warnings,
    });
  }
  return { maintenanceAt, results };
}

export async function pruneActiveStores(args: {
  backend: MemoryBackend;
  stores: ResolvedStorePaths;
  hostId: string;
  projectId?: string;
  now?: () => number;
  stalenessVerifier?: StalenessVerifier;
}): Promise<ActiveStoresMaintenanceResult> {
  const maintenanceAt = new Date((args.now ?? Date.now)()).toISOString();
  const archiveStamp = archiveStampFor(maintenanceAt);
  const results: ActiveStoreMaintenanceResult[] = [];
  for (const store of listActiveStores(args.stores)) {
    const warnings: string[] = [];
    let entriesWritten = 0;
    let archivedFiles: string[] = [];
    try {
      const archived = await archiveDuplicateTitleMemoriesInStore({
        backend: args.backend,
        storeDir: store.path,
        archiveStamp,
        storeKey: store.key,
        stalenessVerifier: args.stalenessVerifier,
      });
      archivedFiles = archived.archivedFiles;
      warnings.push(...archived.warnings);
    } catch (error) {
      warnings.push(`failed to archive duplicate memories: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      const reindexed = await reindexStore({ backend: args.backend, storeDir: store.path });
      entriesWritten = reindexed.entriesWritten;
      warnings.push(...reindexed.warnings);
      try {
        const touched = await touchStoreMaintenance({
          backend: args.backend,
          storeDir: store.path,
          context: { storeKey: store.key, hostId: args.hostId, projectId: args.projectId, sharedPortable: args.stores.sharedPortable },
          at: maintenanceAt,
        });
        warnings.push(...touched.warnings);
      } catch (error) {
        warnings.push(`failed to update store metadata: ${error instanceof Error ? error.message : String(error)}`);
      }
    } catch (error) {
      warnings.push(`failed to reindex store: ${error instanceof Error ? error.message : String(error)}`);
    }
    results.push({
      storeKey: store.key,
      storePath: store.path,
      entriesWritten,
      archivedFiles,
      warnings,
    });
  }
  return { maintenanceAt, results };
}

export async function archiveDuplicateTitleMemoriesInStore(args: {
  backend: MemoryBackend;
  storeDir: string;
  archiveStamp: string;
  storeKey?: MemoryStoreKey;
  stalenessVerifier?: StalenessVerifier;
}): Promise<ArchiveDuplicateTitleMemoriesResult> {
  return withStoreMutationLock(args.storeDir, () => archiveDuplicateTitleMemoriesInStoreUnlocked(args));
}

async function archiveDuplicateTitleMemoriesInStoreUnlocked(args: {
  backend: MemoryBackend;
  storeDir: string;
  archiveStamp: string;
  storeKey?: MemoryStoreKey;
  stalenessVerifier?: StalenessVerifier;
}): Promise<ArchiveDuplicateTitleMemoriesResult> {
  const files = (await args.backend.listMarkdownFiles(args.storeDir))
    .filter((file) => file.endsWith(".md") && file !== "MEMORY.md" && isSafeMemoryFileName(file))
    .sort();
  const firstFileByTitle = new Map<string, string>();
  const archivedFiles: string[] = [];
  const warnings: string[] = [];
  for (const file of files) {
    let contents: string | null;
    try {
      contents = await args.backend.readText(join(args.storeDir, file));
    } catch (error) {
      warnings.push(`${file}: failed to read memory file: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!contents) continue;
    let titleKey: string;
    try {
      const record = parseMemoryFile(contents);
      titleKey = normalizeTitle(memoryTitle(record, file));
    } catch (error) {
      warnings.push(`${file}: failed to parse memory file: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!titleKey) continue;
    if (!firstFileByTitle.has(titleKey)) {
      firstFileByTitle.set(titleKey, file);
      continue;
    }
    try {
      if (args.stalenessVerifier) {
        const verification = await verifyDuplicateArchiveWithFallback({
          verifier: args.stalenessVerifier,
          prompt: buildDuplicateStalenessPrompt({ storeKey: args.storeKey, fileName: file, keptFileName: firstFileByTitle.get(titleKey) ?? "(unknown)", memoryText: contents }),
          warnings,
          fileName: file,
        });
        if (!verification.archive) {
          warnings.push(`${file}: duplicate archive rejected by stalenessVerification${verification.reason ? `: ${verification.reason}` : ""}`);
          continue;
        }
      }
      await args.backend.archiveFile({ storeDir: args.storeDir, fileName: file, archiveStamp: args.archiveStamp });
      archivedFiles.push(file);
    } catch (error) {
      warnings.push(`${file}: failed to archive duplicate memory file: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { archivedFiles, warnings };
}

export function renderReindexReport(result: ActiveStoresMaintenanceResult): string {
  return [
    "pi-agent-memory reindex",
    `- lastMaintenanceAt: ${result.maintenanceAt}`,
    "- stores:",
    ...result.results.flatMap((store) => [
      `  - ${store.storeKey}: ${store.entriesWritten} indexed entries`,
      ...(store.warnings.length ? store.warnings.map((warning) => `    warning: ${warning}`) : []),
    ]),
  ].join("\n");
}

export function renderPruneReport(result: ActiveStoresMaintenanceResult): string {
  const archivedCount = result.results.reduce((total, store) => total + store.archivedFiles.length, 0);
  return [
    "pi-agent-memory prune",
    "- rule: archive duplicate-title memory files within each active store, then reindex",
    `- lastMaintenanceAt: ${result.maintenanceAt}`,
    `- archivedFiles: ${archivedCount}`,
    "- stores:",
    ...result.results.flatMap((store) => [
      `  - ${store.storeKey}: archived ${store.archivedFiles.length}, indexed ${store.entriesWritten}`,
      ...(store.archivedFiles.length ? store.archivedFiles.map((file) => `    archived: ${file}`) : []),
      ...(store.warnings.length ? store.warnings.map((warning) => `    warning: ${warning}`) : []),
    ]),
  ].join("\n");
}

async function verifyDuplicateArchiveWithFallback(args: { verifier: StalenessVerifier; prompt: string; warnings: string[]; fileName: string }): Promise<{ archive: boolean; reason?: string }> {
  try {
    const result = await args.verifier(args.prompt);
    return parseStalenessResult(typeof result === "string" ? result : result.text);
  } catch (error) {
    args.warnings.push(`${args.fileName}: stalenessVerification failed closed; archive skipped: ${error instanceof Error ? error.message : String(error)}`);
    return { archive: false, reason: "verification failed closed" };
  }
}

function buildDuplicateStalenessPrompt(args: { storeKey?: MemoryStoreKey; fileName: string; keptFileName: string; memoryText: string }): string {
  return [
    `Store: ${args.storeKey ?? "unknown"}`,
    `Duplicate candidate to archive: ${args.fileName}`,
    `Kept duplicate title file: ${args.keptFileName}`,
    "Memory body:",
    sanitizeMemoryTextForModelPrompt(args.memoryText),
  ].join("\n");
}

function parseStalenessResult(raw: string): { archive: boolean; reason?: string } {
  const trimmed = raw.trim();
  const parsed = JSON.parse(trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? trimmed.match(/(\{[\s\S]*\})/)?.[1] ?? trimmed);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("stalenessVerification did not return an object");
  if (parsed.archive !== true && parsed.archive !== false && parsed.stale !== true && parsed.stale !== false) {
    throw new Error("stalenessVerification did not return archive boolean");
  }
  return {
    archive: parsed.archive === true || parsed.stale === true,
    reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
  };
}

async function existingIndexTitlesByFile(backend: MemoryBackend, storeDir: string, warnings: string[]): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  try {
    const existingIndex = await backend.readText(join(storeDir, "MEMORY.md"));
    if (!existingIndex) return titles;
    for (const entry of parseMemoryIndexWithWarnings(existingIndex).entries) {
      titles.set(entry.fileName, entry.title);
    }
  } catch (error) {
    warnings.push(`MEMORY.md: failed to read existing index for title preservation: ${error instanceof Error ? error.message : String(error)}`);
  }
  return titles;
}

function memoryTitle(record: { name: string; description: string; metadata?: Record<string, string> }, fileName: string, existingIndexTitle?: string): string {
  return nonEmpty(record.metadata?.title) || nonEmpty(existingIndexTitle) || record.description || record.name || fileName;
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function normalizeTitle(title: string): string {
  return title.trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function archiveStampFor(timestamp: string): string {
  return timestamp.replace(/:/g, "-").replace(/\.\d{3}Z$/, "Z");
}
