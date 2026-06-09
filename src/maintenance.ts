import { join } from "node:path";
import type { MemoryBackend } from "./backend.ts";
import { isSafeMemoryFileName, parseMemoryFile, renderMemoryIndex, type MemoryIndexEntry } from "./memory-files.ts";
import type { MemoryStoreKey } from "./engine.ts";
import { listActiveStores, type ResolvedStorePaths } from "./stores.ts";
import { touchStoreMaintenance } from "./store-metadata.ts";

export interface ReindexStoreResult {
  entriesWritten: number;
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
  const files = (await args.backend.listMarkdownFiles(args.storeDir))
    .filter((file) => file.endsWith(".md") && file !== "MEMORY.md" && isSafeMemoryFileName(file))
    .sort();
  const entries: MemoryIndexEntry[] = [];
  for (const file of files) {
    const contents = await args.backend.readText(join(args.storeDir, file));
    if (!contents) continue;
    const record = parseMemoryFile(contents);
    const title = memoryTitle(record, file);
    entries.push({ title, fileName: file, hook: record.description || title });
  }
  await args.backend.writeText(join(args.storeDir, "MEMORY.md"), renderMemoryIndex(entries));
  return { entriesWritten: entries.length };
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
      entriesWritten = (await reindexStore({ backend: args.backend, storeDir: store.path })).entriesWritten;
      await touchStoreMaintenance({
        backend: args.backend,
        storeDir: store.path,
        context: { storeKey: store.key, hostId: args.hostId, projectId: args.projectId, sharedPortable: args.stores.sharedPortable },
        at: maintenanceAt,
      });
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
}): Promise<ActiveStoresMaintenanceResult> {
  const maintenanceAt = new Date((args.now ?? Date.now)()).toISOString();
  const archiveStamp = archiveStampFor(maintenanceAt);
  const results: ActiveStoreMaintenanceResult[] = [];
  for (const store of listActiveStores(args.stores)) {
    const warnings: string[] = [];
    let entriesWritten = 0;
    let archivedFiles: string[] = [];
    try {
      archivedFiles = await archiveDuplicateTitleMemoriesInStore({
        backend: args.backend,
        storeDir: store.path,
        archiveStamp,
      });
      entriesWritten = (await reindexStore({ backend: args.backend, storeDir: store.path })).entriesWritten;
      await touchStoreMaintenance({
        backend: args.backend,
        storeDir: store.path,
        context: { storeKey: store.key, hostId: args.hostId, projectId: args.projectId, sharedPortable: args.stores.sharedPortable },
        at: maintenanceAt,
      });
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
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
}): Promise<string[]> {
  const files = (await args.backend.listMarkdownFiles(args.storeDir))
    .filter((file) => file.endsWith(".md") && file !== "MEMORY.md" && isSafeMemoryFileName(file))
    .sort();
  const firstFileByTitle = new Map<string, string>();
  const archivedFiles: string[] = [];
  for (const file of files) {
    const contents = await args.backend.readText(join(args.storeDir, file));
    if (!contents) continue;
    const record = parseMemoryFile(contents);
    const titleKey = normalizeTitle(memoryTitle(record, file));
    if (!titleKey) continue;
    if (!firstFileByTitle.has(titleKey)) {
      firstFileByTitle.set(titleKey, file);
      continue;
    }
    await args.backend.archiveFile({ storeDir: args.storeDir, fileName: file, archiveStamp: args.archiveStamp });
    archivedFiles.push(file);
  }
  return archivedFiles;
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

function memoryTitle(record: { name: string; description: string }, fileName: string): string {
  return record.description || record.name || fileName;
}

function normalizeTitle(title: string): string {
  return title.trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function archiveStampFor(timestamp: string): string {
  return timestamp.replace(/:/g, "-").replace(/\.\d{3}Z$/, "Z");
}
