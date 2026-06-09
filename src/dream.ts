import { join } from "node:path";
import type { MemoryBackend } from "./backend.ts";
import type { MemoryStoreKey } from "./engine.ts";
import { isSafeMemoryFileName, renderMemoryFile } from "./memory-files.ts";
import { completeTextWithFallback, type ModelRouterRegistry } from "./model-router.ts";
import { pruneActiveStores, reindexActiveStores, type ActiveStoreMaintenanceResult } from "./maintenance.ts";
import { touchStoreDream } from "./store-metadata.ts";
import { listActiveStores, type ResolvedStorePaths } from "./stores.ts";
import { findRecentSessionFiles, readSessionTranscriptPreview } from "./transcripts.ts";

export function shouldRunDream(args: {
  nowMs: number;
  lastDreamAtMs: number;
  sessionCountSinceLastDream: number;
  mutationCountSinceLastDream: number;
  minHoursBetweenRuns: number;
  minSessions: number;
  minMutations: number;
}): boolean {
  const lastDreamAtMs = Number.isFinite(args.lastDreamAtMs) ? args.lastDreamAtMs : 0;
  const hoursElapsed = (args.nowMs - lastDreamAtMs) / (1000 * 60 * 60);
  return (
    hoursElapsed >= args.minHoursBetweenRuns &&
    args.sessionCountSinceLastDream >= args.minSessions &&
    args.mutationCountSinceLastDream >= args.minMutations
  );
}

export interface DreamPlan {
  creates: Array<{ fileName: string; title: string; description: string; body: string; metadata: Record<string, string> }>;
  archives: string[];
  malformedCreateCount?: number;
}

export interface DreamPlannerResult {
  text: string;
  usedModelRef?: string;
  usedSessionFallback?: boolean;
}

export type DreamPlanner = (prompt: string) => Promise<string | DreamPlannerResult>;

export type DreamMaintenanceSource = "deterministic" | "llm" | "deterministic-fallback";

export interface DreamMaintenanceResult {
  dreamAt: string;
  source: DreamMaintenanceSource;
  results: ActiveStoreMaintenanceResult[];
  warnings: string[];
  storeSummaries: string[];
  transcriptPreviews: string[];
  usedModelRef?: string;
  usedSessionFallback?: boolean;
}

const DREAM_SYSTEM_PROMPT = [
  "You maintain pi-agent-memory stores.",
  "Return strict JSON only: {\"creates\":[{\"fileName\":string,\"title\":string,\"description\":string,\"body\":string,\"metadata\":object}],\"archives\":[string]}",
  "Create only durable consolidated memories. Archive only exact memory file names that are obsolete after consolidation.",
].join("\n");

export function buildDreamPrompt(args: { storeSummaries: string[]; transcriptPreviews: string[] }): string {
  return [
    "You are consolidating pi-agent-memory stores.",
    "Review the stores, merge duplicates, keep only durable facts, and return a JSON DreamPlan.",
    "Store summaries:",
    ...args.storeSummaries,
    "Transcript previews:",
    ...args.transcriptPreviews,
  ].join("\n\n");
}

export async function runDreamMaintenance(args: {
  backend: MemoryBackend;
  stores: ResolvedStorePaths;
  hostId: string;
  projectId?: string;
  now?: () => number;
  transcriptDir?: string;
  dreamPlanner?: DreamPlanner;
}): Promise<DreamMaintenanceResult> {
  const dreamAt = new Date((args.now ?? Date.now)()).toISOString();
  const archiveStamp = archiveStampFor(dreamAt);
  const warnings: string[] = [];
  const storeSummaries = await gatherStoreSummaries({ backend: args.backend, stores: args.stores });
  const transcriptPreviews = gatherTranscriptPreviews(args.transcriptDir, warnings);
  const prompt = buildDreamPrompt({ storeSummaries, transcriptPreviews });

  let source: DreamMaintenanceSource = args.dreamPlanner ? "llm" : "deterministic";
  let results: ActiveStoreMaintenanceResult[];
  let usedModelRef: string | undefined;
  let usedSessionFallback: boolean | undefined;

  if (args.dreamPlanner) {
    try {
      const plannerResult = normalizeDreamPlannerResult(await args.dreamPlanner(prompt));
      usedModelRef = plannerResult.usedModelRef;
      usedSessionFallback = plannerResult.usedSessionFallback;
      const plan = parseDreamPlan(plannerResult.text);
      results = await applyDreamPlan({
        backend: args.backend,
        stores: args.stores,
        hostId: args.hostId,
        projectId: args.projectId,
        plan,
        archiveStamp,
        now: args.now,
      });
    } catch (error) {
      source = "deterministic-fallback";
      warnings.push(`dream model planning failed; used deterministic fallback: ${error instanceof Error ? error.message : String(error)}`);
      results = (await reindexActiveStores({
        backend: args.backend,
        stores: args.stores,
        hostId: args.hostId,
        projectId: args.projectId,
        now: args.now,
      })).results;
    }
  } else {
    results = (await pruneActiveStores({
      backend: args.backend,
      stores: args.stores,
      hostId: args.hostId,
      projectId: args.projectId,
      now: args.now,
    })).results;
  }

  warnings.push(...results.flatMap((result) => result.warnings.map((warning) => `${result.storeKey}/${warning}`)));
  const resetWarnings = await resetDreamMetadata({
    backend: args.backend,
    stores: args.stores,
    hostId: args.hostId,
    projectId: args.projectId,
    at: dreamAt,
  });
  warnings.push(...resetWarnings);

  return {
    dreamAt,
    source,
    results,
    warnings,
    storeSummaries,
    transcriptPreviews,
    usedModelRef,
    usedSessionFallback,
  };
}

export async function runDreamPlanningWithModelRouter(args: {
  prompt: string;
  configuredChain: string[];
  sessionModelRef?: string;
  modelRegistry: ModelRouterRegistry;
  signal?: AbortSignal;
  now?: () => number;
}): Promise<DreamPlannerResult> {
  return completeTextWithFallback({
    action: "dream",
    configuredChain: args.configuredChain,
    sessionModelRef: args.sessionModelRef,
    modelRegistry: args.modelRegistry,
    systemPrompt: DREAM_SYSTEM_PROMPT,
    userPrompt: args.prompt,
    signal: args.signal,
    now: args.now,
  });
}

async function gatherStoreSummaries(args: { backend: MemoryBackend; stores: ResolvedStorePaths }): Promise<string[]> {
  const summaries: string[] = [];
  for (const store of listActiveStores(args.stores)) {
    const index = await args.backend.readText(join(store.path, "MEMORY.md"));
    summaries.push([`Store ${store.key} (${store.kind})`, index?.trim() || "(empty)"].join("\n"));
  }
  return summaries;
}

function gatherTranscriptPreviews(transcriptDir: string | undefined, warnings: string[]): string[] {
  if (!transcriptDir) return [];
  try {
    return findRecentSessionFiles(transcriptDir).flatMap((path) => {
      try {
        return [`Transcript ${path}\n${readSessionTranscriptPreview(path)}`];
      } catch (error) {
        warnings.push(`failed to read transcript preview ${path}: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      }
    });
  } catch (error) {
    warnings.push(`failed to gather transcript previews: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

async function applyDreamPlan(args: {
  backend: MemoryBackend;
  stores: ResolvedStorePaths;
  hostId: string;
  projectId?: string;
  plan: DreamPlan;
  archiveStamp: string;
  now?: () => number;
}): Promise<ActiveStoreMaintenanceResult[]> {
  const resultByStore = new Map<MemoryStoreKey, ActiveStoreMaintenanceResult>();
  for (const store of listActiveStores(args.stores)) {
    resultByStore.set(store.key, {
      storeKey: store.key,
      storePath: store.path,
      entriesWritten: 0,
      archivedFiles: [],
      warnings: [],
    });
  }

  let createFailures = args.plan.malformedCreateCount ?? 0;
  if (createFailures > 0) {
    firstResult(resultByStore)?.warnings.push(`malformed create entries ignored: ${createFailures}`);
  }
  for (const create of args.plan.creates) {
    if (!isSafeMemoryFileName(create.fileName)) {
      firstResult(resultByStore)?.warnings.push(`${create.fileName}: invalid create target`);
      createFailures++;
      continue;
    }
    const target = targetStoreForCreate(args.stores, create.metadata);
    if (!target) {
      firstResult(resultByStore)?.warnings.push(`${create.fileName}: no active store available for create`);
      createFailures++;
      continue;
    }
    try {
      await args.backend.writeText(join(target.path, create.fileName), renderMemoryFile({
        name: create.fileName.replace(/\.md$/, ""),
        description: create.description || create.title,
        metadata: create.metadata,
        body: create.body,
      }));
    } catch (error) {
      resultByStore.get(target.key)?.warnings.push(`${create.fileName}: failed to create planned memory: ${error instanceof Error ? error.message : String(error)}`);
      createFailures++;
    }
  }

  const archivesAllowed = args.plan.archives.length === 0 || (args.plan.creates.length > 0 && createFailures === 0);
  if (archivesAllowed) {
    for (const fileName of args.plan.archives) {
      if (!isSafeMemoryFileName(fileName)) {
        for (const result of resultByStore.values()) result.warnings.push(`${fileName}: invalid archive target`);
        continue;
      }
      let archived = false;
      for (const store of listActiveStores(args.stores)) {
        if (await args.backend.readText(join(store.path, fileName)) === null) continue;
        try {
          await args.backend.archiveFile({ storeDir: store.path, fileName, archiveStamp: args.archiveStamp });
          resultByStore.get(store.key)?.archivedFiles.push(fileName);
          archived = true;
        } catch (error) {
          resultByStore.get(store.key)?.warnings.push(`${fileName}: failed to archive planned memory: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (!archived) firstResult(resultByStore)?.warnings.push(`${fileName}: archive target not found in active stores`);
    }
  } else {
    firstResult(resultByStore)?.warnings.push("planned archives skipped because creates were not safely established");
  }

  const reindexed = await reindexActiveStores({
    backend: args.backend,
    stores: args.stores,
    hostId: args.hostId,
    projectId: args.projectId,
    now: args.now,
  });
  for (const reindex of reindexed.results) {
    const result = resultByStore.get(reindex.storeKey);
    if (!result) continue;
    result.entriesWritten = reindex.entriesWritten;
    result.warnings.push(...reindex.warnings);
  }
  return [...resultByStore.values()];
}

function firstResult(resultByStore: Map<MemoryStoreKey, ActiveStoreMaintenanceResult>): ActiveStoreMaintenanceResult | undefined {
  return resultByStore.values().next().value;
}

function targetStoreForCreate(stores: ResolvedStorePaths, metadata: Record<string, string>): { key: MemoryStoreKey; path: string } | null {
  const scope = metadata.scope === "project" ? "project" : "personal";
  const local = metadata.portability === "host-local";
  if (scope === "project") {
    if (local && stores.projectLocal) return { key: "projectLocal", path: stores.projectLocal };
    return stores.projectShared ? { key: "projectShared", path: stores.projectShared } : null;
  }
  if (local) return { key: "personalLocal", path: stores.personalLocal };
  return { key: "personalShared", path: stores.personalShared };
}

async function resetDreamMetadata(args: {
  backend: MemoryBackend;
  stores: ResolvedStorePaths;
  hostId: string;
  projectId?: string;
  at: string;
}): Promise<string[]> {
  const warnings: string[] = [];
  for (const store of listActiveStores(args.stores)) {
    try {
      const result = await touchStoreDream({
        backend: args.backend,
        storeDir: store.path,
        context: { storeKey: store.key, hostId: args.hostId, projectId: args.projectId, sharedPortable: args.stores.sharedPortable },
        at: args.at,
      });
      warnings.push(...result.warnings.map((warning) => `${store.key}/${warning}`));
    } catch (error) {
      warnings.push(`${store.key}/failed to update dream metadata: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return warnings;
}

function normalizeDreamPlannerResult(result: string | DreamPlannerResult): DreamPlannerResult {
  return typeof result === "string" ? { text: result } : result;
}

function parseDreamPlan(raw: string): DreamPlan {
  const parsed = parseJson(raw);
  if (!isRecord(parsed)) throw new Error("dream planner did not return an object");
  if (!Array.isArray(parsed.creates) && !Array.isArray(parsed.archives)) {
    throw new Error("dream planner did not return creates or archives arrays");
  }
  const rawCreates = Array.isArray(parsed.creates) ? parsed.creates : [];
  const creates: DreamPlan["creates"] = [];
  let malformedCreateCount = 0;
  for (const rawCreate of rawCreates) {
    const create = normalizeCreate(rawCreate);
    if (create) creates.push(create);
    else malformedCreateCount++;
  }
  const archives = Array.isArray(parsed.archives) ? parsed.archives.filter((value): value is string => typeof value === "string") : [];
  return { creates: creates.slice(0, 20), archives: archives.slice(0, 50), malformedCreateCount };
}

function normalizeCreate(value: unknown): DreamPlan["creates"][number] | null {
  if (!isRecord(value)) return null;
  const fileName = stringValue(value.fileName).trim();
  const body = stringValue(value.body).trim();
  const title = stringValue(value.title).trim() || fileName.replace(/\.md$/, "");
  if (!fileName || !body || !title) return null;
  const metadata: Record<string, string> = {};
  if (isRecord(value.metadata)) {
    for (const [key, metadataValue] of Object.entries(value.metadata)) {
      if (typeof metadataValue === "string" && metadataValue.trim()) metadata[key] = metadataValue.trim();
    }
  }
  return {
    fileName,
    title,
    description: stringValue(value.description).trim() || title,
    body,
    metadata,
  };
}

function parseJson(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i) ?? trimmed.match(/(\{[\s\S]*\})/);
    if (!match) throw new Error("dream planner returned invalid JSON");
    return JSON.parse(match[1]);
  }
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function archiveStampFor(timestamp: string): string {
  return timestamp.replace(/:/g, "-").replace(/\.\d{3}Z$/, "Z");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
