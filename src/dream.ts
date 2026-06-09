import { join } from "node:path";
import type { MemoryBackend } from "./backend.ts";
import type { MemoryStoreKey } from "./engine.ts";
import { isSafeMemoryFileName, renderMemoryFile } from "./memory-files.ts";
import { completeTextWithFallback, type ModelRouterRegistry } from "./model-router.ts";
import { memoryCandidateLooksSecret, sanitizeMemoryTextForModelPrompt, shouldUseHostLocalStore } from "./persistence.ts";
import { pruneActiveStores, reindexActiveStores, type ActiveStoreMaintenanceResult } from "./maintenance.ts";
import { touchStoreDream, touchStoreMaintenance } from "./store-metadata.ts";
import { withStoreMutationLock } from "./store-lock.ts";
import { listActiveStores, type ResolvedStorePaths } from "./stores.ts";
import { findRecentSessionFiles, readSanitizedSessionTranscriptPreview } from "./transcripts.ts";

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

export interface DreamArchiveTarget {
  storeKey: MemoryStoreKey;
  fileName: string;
}

export interface DreamPlan {
  creates: Array<{ fileName: string; title: string; description: string; body: string; metadata: Record<string, string> }>;
  archives: DreamArchiveTarget[];
  malformedCreateCount?: number;
  malformedArchiveCount?: number;
}

export interface DreamPlannerResult {
  text: string;
  usedModelRef?: string;
  usedSessionFallback?: boolean;
}

export type DreamPlanner = (prompt: string) => Promise<string | DreamPlannerResult>;

export interface StalenessVerificationRunnerResult {
  text: string;
  usedModelRef?: string;
  usedSessionFallback?: boolean;
}

export type StalenessVerifier = (prompt: string) => Promise<string | StalenessVerificationRunnerResult>;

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
  "Return strict JSON only: {\"creates\":[{\"fileName\":string,\"title\":string,\"description\":string,\"body\":string,\"metadata\":object}],\"archives\":[{\"storeKey\":string,\"fileName\":string}]}",
  "Create only durable consolidated memories. Archive only exact store-qualified memory targets that are obsolete after consolidation.",
].join("\n");

const STALENESS_VERIFICATION_SYSTEM_PROMPT = [
  "Verify whether a pi-agent-memory file should be archived as stale or duplicate.",
  "Return strict JSON only: {\"archive\":boolean,\"reason\":string}.",
  "Use archive=false unless the provided evidence clearly shows the memory is obsolete, superseded, or a duplicate.",
].join("\n");

export function buildDreamPrompt(args: { storeSummaries: string[]; transcriptPreviews: string[] }): string {
  return [
    "You are consolidating pi-agent-memory stores.",
    "Review the stores, merge duplicates, keep only durable facts, and return a JSON DreamPlan.",
    "Archive targets must be store-qualified objects: {\"storeKey\":\"personalShared|personalLocal|projectShared|projectLocal\",\"fileName\":\"name.md\"}.",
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
  stalenessVerifier?: StalenessVerifier;
}): Promise<DreamMaintenanceResult> {
  const dreamAt = new Date((args.now ?? Date.now)()).toISOString();
  const archiveStamp = archiveStampFor(dreamAt);
  const warnings: string[] = [];
  const storeSummaries = await gatherStoreSummaries({ backend: args.backend, stores: args.stores, warnings });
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
        stalenessVerifier: args.stalenessVerifier,
      });
    } catch (error) {
      source = "deterministic-fallback";
      warnings.push(`dream model planning failed; used deterministic fallback: ${error instanceof Error ? error.message : String(error)}`);
      results = (await pruneActiveStores({
        backend: args.backend,
        stores: args.stores,
        hostId: args.hostId,
        projectId: args.projectId,
        now: args.now,
        stalenessVerifier: args.stalenessVerifier,
      })).results;
    }
  } else {
    results = (await pruneActiveStores({
      backend: args.backend,
      stores: args.stores,
      hostId: args.hostId,
      projectId: args.projectId,
      now: args.now,
      stalenessVerifier: args.stalenessVerifier,
    })).results;
  }

  warnings.push(...results.flatMap((result) => result.warnings.map((warning) => `${result.storeKey}/${warning}`)));
  const metadataWarnings = await resetDreamMetadata({
    backend: args.backend,
    stores: args.stores,
    hostId: args.hostId,
    projectId: args.projectId,
    at: dreamAt,
  });
  warnings.push(...metadataWarnings);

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
    userPrompt: sanitizeMemoryTextForModelPrompt(args.prompt),
    signal: args.signal,
    now: args.now,
  });
}

export async function runStalenessVerificationWithModelRouter(args: {
  prompt: string;
  configuredChain: string[];
  sessionModelRef?: string;
  modelRegistry: ModelRouterRegistry;
  signal?: AbortSignal;
  now?: () => number;
}): Promise<StalenessVerificationRunnerResult> {
  return completeTextWithFallback({
    action: "stalenessVerification",
    configuredChain: args.configuredChain,
    sessionModelRef: args.sessionModelRef,
    modelRegistry: args.modelRegistry,
    systemPrompt: STALENESS_VERIFICATION_SYSTEM_PROMPT,
    userPrompt: sanitizeMemoryTextForModelPrompt(args.prompt),
    signal: args.signal,
    now: args.now,
  });
}

async function gatherStoreSummaries(args: { backend: MemoryBackend; stores: ResolvedStorePaths; warnings: string[] }): Promise<string[]> {
  const summaries: string[] = [];
  for (const store of listActiveStores(args.stores)) {
    try {
      const index = await args.backend.readText(join(store.path, "MEMORY.md"));
      const files = await args.backend.listMarkdownFiles(store.path);
      const memoryBodies: string[] = [];
      for (const file of files.filter((file) => file.endsWith(".md") && file !== "MEMORY.md" && isSafeMemoryFileName(file)).sort()) {
        try {
          const body = await args.backend.readText(join(store.path, file));
          memoryBodies.push(`### ${file}\n${sanitizeMemoryTextForModelPrompt(body?.trim() || "(empty)")}`);
        } catch (error) {
          args.warnings.push(`${store.key}/${file}: failed to read memory body for dream: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      summaries.push([
        `Store ${store.key} (${store.kind})`,
        "Index:",
        sanitizeMemoryTextForModelPrompt(index?.trim() || "(empty)"),
        "Active memory bodies:",
        memoryBodies.join("\n\n") || "(none)",
      ].join("\n"));
    } catch (error) {
      args.warnings.push(`${store.key}: failed to gather store summary: ${error instanceof Error ? error.message : String(error)}`);
      summaries.push([`Store ${store.key} (${store.kind})`, "(unavailable)"].join("\n"));
    }
  }
  return summaries;
}

function gatherTranscriptPreviews(transcriptDir: string | undefined, warnings: string[]): string[] {
  if (!transcriptDir) return [];
  try {
    return findRecentSessionFiles(transcriptDir).flatMap((path) => {
      try {
        return [`Transcript ${path}\n${readSanitizedSessionTranscriptPreview(path)}`];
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
  stalenessVerifier?: StalenessVerifier;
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
  const malformedArchiveCount = args.plan.malformedArchiveCount ?? 0;
  if (malformedArchiveCount > 0) {
    firstResult(resultByStore)?.warnings.push(`malformed archive entries ignored: ${malformedArchiveCount}`);
  }
  for (const create of args.plan.creates) {
    if (!isSafeMemoryFileName(create.fileName)) {
      firstResult(resultByStore)?.warnings.push(`${create.fileName}: invalid create target`);
      createFailures++;
      continue;
    }
    if (memoryCandidateLooksSecret(create)) {
      firstResult(resultByStore)?.warnings.push(`${create.fileName}: planned create looks sensitive; create skipped`);
      createFailures++;
      continue;
    }
    const metadata = dreamCreateMetadata(create);
    const target = targetStoreForCreate(args.stores, metadata);
    if (!target) {
      firstResult(resultByStore)?.warnings.push(`${create.fileName}: no active store available for create`);
      createFailures++;
      continue;
    }
    try {
      const created = await withStoreMutationLock(target.path, async () => {
        const existing = await args.backend.readText(join(target.path, create.fileName));
        if (existing !== null) return false;
        await args.backend.writeText(join(target.path, create.fileName), renderMemoryFile({
          name: create.fileName.replace(/\.md$/, ""),
          description: create.description || create.title,
          metadata,
          body: create.body,
        }));
        return true;
      });
      if (!created) {
        resultByStore.get(target.key)?.warnings.push(`${create.fileName}: planned create target already exists; create skipped`);
        createFailures++;
        continue;
      }
    } catch (error) {
      resultByStore.get(target.key)?.warnings.push(`${create.fileName}: failed to create planned memory: ${error instanceof Error ? error.message : String(error)}`);
      createFailures++;
    }
  }

  const archivesAllowed = createFailures === 0;
  if (archivesAllowed) {
    for (const archive of args.plan.archives) {
      const label = `${archive.storeKey}/${archive.fileName}`;
      if (!isSafeMemoryFileName(archive.fileName)) {
        resultByStore.get(archive.storeKey)?.warnings.push(`${label}: invalid archive target`);
        continue;
      }
      const store = listActiveStores(args.stores).find((activeStore) => activeStore.key === archive.storeKey);
      if (!store) {
        firstResult(resultByStore)?.warnings.push(`${label}: archive target store is not active`);
        continue;
      }
      try {
        const archived = await withStoreMutationLock(store.path, async () => {
          let memoryText: string | null;
          try {
            memoryText = await args.backend.readText(join(store.path, archive.fileName));
          } catch (error) {
            resultByStore.get(store.key)?.warnings.push(`${label}: failed to read planned archive target: ${error instanceof Error ? error.message : String(error)}`);
            return false;
          }
          if (memoryText === null) {
            resultByStore.get(store.key)?.warnings.push(`${label}: archive target not found in active store`);
            return false;
          }
          if (args.stalenessVerifier) {
            const verification = await verifyArchiveWithFallback({
              verifier: args.stalenessVerifier,
              prompt: buildStalenessPrompt({ storeKey: store.key, fileName: archive.fileName, reason: "dream plan requested archive", memoryText }),
              warnings: resultByStore.get(store.key)?.warnings,
              fileName: archive.fileName,
            });
            if (!verification.archive) {
              resultByStore.get(store.key)?.warnings.push(`${label}: planned archive rejected by stalenessVerification${verification.reason ? `: ${verification.reason}` : ""}`);
              return false;
            }
          }
          await args.backend.archiveFile({ storeDir: store.path, fileName: archive.fileName, archiveStamp: args.archiveStamp });
          return true;
        });
        if (archived) resultByStore.get(store.key)?.archivedFiles.push(archive.fileName);
      } catch (error) {
        resultByStore.get(store.key)?.warnings.push(`${label}: failed to archive planned memory: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } else if (args.plan.archives.length > 0) {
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

function dreamCreateMetadata(create: DreamPlan["creates"][number]): Record<string, string> {
  const metadata: Record<string, string> = { ...create.metadata, title: create.title };
  if (!Object.hasOwn(metadata, "portability") && shouldUseHostLocalStore([create.title, create.description, create.body].join("\n"))) {
    metadata.portability = "host-local";
  }
  return metadata;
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

async function touchMaintenanceMetadata(args: {
  backend: MemoryBackend;
  stores: ResolvedStorePaths;
  hostId: string;
  projectId?: string;
  at: string;
}): Promise<string[]> {
  const warnings: string[] = [];
  for (const store of listActiveStores(args.stores)) {
    try {
      const result = await touchStoreMaintenance({
        backend: args.backend,
        storeDir: store.path,
        context: { storeKey: store.key, hostId: args.hostId, projectId: args.projectId, sharedPortable: args.stores.sharedPortable },
        at: args.at,
      });
      warnings.push(...result.warnings.map((warning) => `${store.key}/${warning}`));
    } catch (error) {
      warnings.push(`${store.key}/failed to update maintenance metadata: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return warnings;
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

function normalizeStalenessVerificationResult(result: string | StalenessVerificationRunnerResult): StalenessVerificationRunnerResult {
  return typeof result === "string" ? { text: result } : result;
}

async function verifyArchiveWithFallback(args: { verifier: StalenessVerifier; prompt: string; warnings?: string[]; fileName: string }): Promise<{ archive: boolean; reason?: string }> {
  try {
    return parseStalenessVerification(normalizeStalenessVerificationResult(await args.verifier(args.prompt)).text);
  } catch (error) {
    args.warnings?.push(`${args.fileName}: stalenessVerification failed closed; archive skipped: ${error instanceof Error ? error.message : String(error)}`);
    return { archive: false, reason: "verification failed closed" };
  }
}

function buildStalenessPrompt(args: { storeKey: string; fileName: string; reason: string; memoryText: string }): string {
  return [
    `Store: ${args.storeKey}`,
    `File: ${args.fileName}`,
    `Archive reason: ${args.reason}`,
    "Memory body:",
    sanitizeMemoryTextForModelPrompt(args.memoryText),
  ].join("\n");
}

function parseStalenessVerification(raw: string): { archive: boolean; reason?: string } {
  const parsed = parseJson(raw);
  if (!isRecord(parsed)) throw new Error("stalenessVerification did not return an object");
  if (parsed.archive !== true && parsed.archive !== false && parsed.stale !== true && parsed.stale !== false) {
    throw new Error("stalenessVerification did not return archive boolean");
  }
  return {
    archive: parsed.archive === true || parsed.stale === true,
    reason: stringValue(parsed.reason).trim() || undefined,
  };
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
  const rawArchives = Array.isArray(parsed.archives) ? parsed.archives : [];
  const archives: DreamArchiveTarget[] = [];
  let malformedArchiveCount = 0;
  for (const rawArchive of rawArchives) {
    const archive = normalizeArchiveTarget(rawArchive);
    if (archive) archives.push(archive);
    else malformedArchiveCount++;
  }
  return { creates: creates.slice(0, 20), archives: archives.slice(0, 50), malformedCreateCount, malformedArchiveCount };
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
  metadata.type = normalizeMetadataType(metadata.type);
  return {
    fileName,
    title,
    description: stringValue(value.description).trim() || title,
    body,
    metadata,
  };
}

function normalizeArchiveTarget(value: unknown): DreamArchiveTarget | null {
  if (typeof value === "string") return parseArchiveMemoryKey(value);
  if (!isRecord(value)) return null;
  const memoryKey = parseArchiveMemoryKey(stringValue(value.memoryKey).trim());
  if (memoryKey) return memoryKey;
  const storeKey = stringValue(value.storeKey).trim();
  const fileName = stringValue(value.fileName).trim();
  if (!isMemoryStoreKey(storeKey) || !fileName) return null;
  return { storeKey, fileName };
}

function parseArchiveMemoryKey(value: string): DreamArchiveTarget | null {
  const trimmed = value.trim();
  const match = trimmed.match(/^(personalShared|personalLocal|projectShared|projectLocal)[/:](.+)$/);
  if (!match) return null;
  return { storeKey: match[1] as MemoryStoreKey, fileName: match[2].trim() };
}

function isMemoryStoreKey(value: string): value is MemoryStoreKey {
  return value === "personalShared" || value === "personalLocal" || value === "projectShared" || value === "projectLocal";
}

function normalizeMetadataType(type: string | undefined): "user" | "feedback" | "project" | "reference" {
  switch ((type ?? "").trim().toLowerCase()) {
    case "feedback":
      return "feedback";
    case "project":
    case "decision":
      return "project";
    case "reference":
      return "reference";
    case "user":
    case "preference":
    case "instruction":
      return "user";
    default:
      return "reference";
  }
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
