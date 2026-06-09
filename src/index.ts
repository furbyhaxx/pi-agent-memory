import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir, hasProjectTrustInputs, ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { hostname } from "node:os";
import { basename, join, resolve as resolvePath } from "node:path";
import { createFsMemoryBackend, type MemoryBackend } from "./backend.ts";
import { loadMemoryConfig } from "./config.ts";
import { registerMemoryCommands } from "./commands.ts";
import { MemoryEngine, type MemoryStoreKey } from "./engine.ts";
import { normalizeGitRemote, resolveHostId, resolveProjectFingerprint, resolveStableProjectId } from "./identity.ts";
import { isSafeMemoryFileName, parseMemoryFile, parseMemoryIndexWithWarnings } from "./memory-files.ts";
import { pruneActiveStores, reindexActiveStores, renderPruneReport, renderReindexReport } from "./maintenance.ts";
import { exchangeTextFromMessages, persistExchangeMemories, runSaveExtractionWithModelRouter } from "./persistence.ts";
import { buildRecallDebugSnapshot, renderRecallReminder, selectRecallCandidates, type RecallEntry, type RecallIndexEntry } from "./recall.ts";
import { listActiveStores, resolveStorePaths, type ResolvedStorePaths } from "./stores.ts";
import { renderMemorySearchReport, searchMemoryStores } from "./search.ts";
import { incrementStoreSessionCount, type StoreMetadata } from "./store-metadata.ts";
import type { PiAgentMemoryConfig } from "./types.ts";

export interface CurrentRuntime {
  config: PiAgentMemoryConfig;
  stores: ResolvedStorePaths;
  hostId: string;
  projectId: string;
  recallIndexEntries: LoadedRecallIndexEntry[];
  recallWarnings: string[];
}

export interface LoadedRecallIndexEntry extends RecallIndexEntry {
  storeKey: MemoryStoreKey;
  storePath: string;
}

interface LoadedRecallIndex {
  entries: LoadedRecallIndexEntry[];
  counts: Partial<Record<MemoryStoreKey, number>>;
  warnings: string[];
}

interface LoadedRecallEntries {
  entries: RecallEntry[];
  warnings: string[];
}

export default function piAgentMemoryExtension(pi: ExtensionAPI) {
  const engine = new MemoryEngine();
  const backend = createFsMemoryBackend();
  let currentRuntime: CurrentRuntime | undefined;
  registerMemoryCommands(pi, engine, async (command, args) => {
    if (command === "memory:search") {
      if (!currentRuntime) return "pi-agent-memory search: no runtime state recorded yet.";
      const result = await searchMemoryStores({ backend, stores: currentRuntime.stores, query: args });
      return renderMemorySearchReport({ query: args, result });
    }
    if (command === "memory:reindex") {
      if (!currentRuntime) return "pi-agent-memory reindex: no runtime state recorded yet.";
      const result = await reindexActiveStores({
        backend,
        stores: currentRuntime.stores,
        hostId: currentRuntime.hostId,
        projectId: currentRuntime.projectId,
        now: () => engine.getNow(),
      });
      currentRuntime = await refreshRecallRuntime({ currentRuntime, backend, engine });
      return renderReindexReport(result);
    }
    if (command === "memory:prune") {
      if (!currentRuntime) return "pi-agent-memory prune: no runtime state recorded yet.";
      const result = await pruneActiveStores({
        backend,
        stores: currentRuntime.stores,
        hostId: currentRuntime.hostId,
        projectId: currentRuntime.projectId,
        now: () => engine.getNow(),
      });
      currentRuntime = await refreshRecallRuntime({ currentRuntime, backend, engine });
      return renderPruneReport(result);
    }
    return engine.renderCommandReport(command);
  });

  pi.on("project_trust", async (event, ctx) => {
    const agentDir = getAgentDir();
    const cwd = normalizeCwd(event.cwd);
    const remembered = resolveProjectTrustDecision(agentDir, cwd);
    if (remembered !== null) {
      return { trusted: remembered ? "yes" as const : "no" as const, remember: true };
    }

    if (!ctx.hasUI) return { trusted: "undecided" as const };
    const ok = await ctx.ui.confirm(
      "Grant Pi project trust?",
      [
        cwd,
        "",
        "pi-agent-memory is participating in Pi's global project trust decision.",
        "Choosing Yes grants Pi project trust for this project and enables pi-agent-memory project stores.",
        "Choosing No rejects Pi project trust for this project and keeps pi-agent-memory project stores disabled.",
        "This yes/no decision will be remembered by Pi.",
      ].join("\n"),
    );
    return { trusted: ok ? "yes" as const : "no" as const, remember: true };
  });

  pi.on("session_start", async (_event, ctx) => {
    const agentDir = getAgentDir();
    const cwd = normalizeCwd(ctx.cwd);
    const projectTrusted = resolveEffectiveProjectTrust({ agentDir, cwd });
    const configResult = loadMemoryConfig(cwd, agentDir, { projectTrusted });
    const hostId = resolveHostId({ configuredHostId: configResult.config.memory.hostId, hostname: hostname() });
    const normalizedRemote = resolveGitOrigin(cwd);
    const projectFingerprint = resolveProjectFingerprint({ normalizedRemote, cwd });
    const projectId = resolveStableProjectId({
      registryPath: join(agentDir, "pi-agent-memory", "projects.json"),
      fingerprint: projectFingerprint,
      suggestedId: suggestProjectId(projectFingerprint, cwd),
    });
    const stores = resolveStorePaths({
      agentDir,
      sharedRoot: configResult.config.memory.sharedRoot,
      hostId,
      projectId,
      enableProjectStore: engine.shouldUseProjectMemory({ trustedProject: projectTrusted, projectId }),
    });
    const storeMetadata = await incrementActiveStoreSessionCounts({
      backend,
      stores,
      hostId,
      projectId,
    });
    const loadedIndex = await loadRecallIndexFromStores(stores, backend);
    const recallWarnings = [...storeMetadata.warnings, ...loadedIndex.warnings];
    engine.noteRuntimeState({
      cwd,
      hostId,
      projectFingerprint,
      projectId,
      projectTrusted,
      sharedPortable: stores.sharedPortable,
      configSources: configResult.sources,
      activeStorePaths: toActiveStorePaths(stores),
      indexedRecallEntryCounts: loadedIndex.counts,
      recallWarnings: loadedIndex.warnings,
      recall: configResult.config.memory.recall,
      dream: configResult.config.memory.dream,
      modelChains: configResult.config.memory.modelChains,
      lastDreamAt: latestMetadataTimestamp(storeMetadata.metadata, "lastDreamAt") ?? undefined,
    });
    engine.updateRecallIndexEntries(loadedIndex.entries, loadedIndex.counts, recallWarnings);
    engine.updateLoadedRecallEntries([]);
    currentRuntime = { config: configResult.config, stores, hostId, projectId, recallIndexEntries: loadedIndex.entries, recallWarnings };
  });

  pi.on("before_agent_start", async (event, _ctx) => {
    if (!currentRuntime) return undefined;
    const prepared = await prepareRecallRuntimeInjection({
      currentRuntime,
      backend,
      engine,
      userPrompt: event.prompt,
    });
    currentRuntime = prepared.currentRuntime;
    if (!prepared.reminder) return undefined;
    return {
      systemPrompt: `${event.systemPrompt}\n\n<memory-runtime>\n${prepared.reminder}\n</memory-runtime>`,
    };
  });

  pi.on("agent_end", async (event, ctx) => {
    if (!currentRuntime) return undefined;
    const saveExtractionChain = currentRuntime.config.memory.modelChains.saveExtraction;
    let usedModel: { usedModelRef: string; usedSessionFallback: boolean } | undefined;
    const llmExtractor = saveExtractionChain.length > 0
      ? async () => {
        const result = await runSaveExtractionWithModelRouter({
          exchangeText: exchangeTextFromMessages(event.messages),
          configuredChain: saveExtractionChain,
          sessionModelRef: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined,
          modelRegistry: ctx.modelRegistry,
          signal: ctx.signal,
          now: () => engine.getNow(),
        });
        usedModel = { usedModelRef: result.usedModelRef, usedSessionFallback: result.usedSessionFallback };
        return result.text;
      }
      : undefined;
    const outcome = await persistExchangeMemories({
      backend,
      stores: currentRuntime.stores,
      hostId: currentRuntime.hostId,
      projectId: currentRuntime.projectId,
      archiveStamp: archiveStampFromTime(engine.getNow()),
      messages: event.messages,
      llmExtractor,
    });
    if (usedModel) {
      outcome.usedModelRef = usedModel.usedModelRef;
      outcome.usedSessionFallback = usedModel.usedSessionFallback;
    }
    engine.notePersistenceOutcome(outcome);
    currentRuntime = await refreshRecallRuntime({ currentRuntime, backend, engine });
    if (ctx.hasUI && outcome.created + outcome.updated > 0) {
      ctx.ui.setStatus("pi-agent-memory", `memory saved: ${outcome.created} created, ${outcome.updated} updated`);
    }
    return undefined;
  });
}

function resolveProjectTrustDecision(agentDir: string, cwd: string): boolean | null {
  return new ProjectTrustStore(agentDir).get(cwd);
}

export function resolveEffectiveProjectTrust(args: {
  agentDir: string;
  cwd: string;
  argv?: readonly string[];
  trustStore?: Pick<ProjectTrustStore, "get">;
  hasTrustInputs?: (cwd: string) => boolean;
}): boolean {
  const cliOverride = resolveProjectTrustOverride(args.argv ?? process.argv.slice(2));
  if (cliOverride !== undefined) return cliOverride;

  const hasTrustInputs = args.hasTrustInputs ?? hasProjectTrustInputs;
  if (!hasTrustInputs(args.cwd)) return true;

  const trustStore = args.trustStore ?? new ProjectTrustStore(args.agentDir);
  return trustStore.get(args.cwd) === true;
}

function resolveProjectTrustOverride(argv: readonly string[]): boolean | undefined {
  let override: boolean | undefined;
  for (const arg of argv) {
    if (arg === "--approve" || arg === "-a") override = true;
    if (arg === "--no-approve" || arg === "-na") override = false;
  }
  return override;
}

function normalizeCwd(cwd: string): string {
  return resolvePath(cwd);
}

function resolveGitOrigin(cwd: string): string | null {
  try {
    const remote = execFileSync("git", ["config", "--get", "remote.origin.url"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return normalizeGitRemote(remote);
  } catch {
    return null;
  }
}

function suggestProjectId(fingerprint: string, cwd: string): string {
  return fingerprint.startsWith("cwd:") ? basename(cwd) : basename(fingerprint);
}

function toActiveStorePaths(stores: ResolvedStorePaths): Partial<Record<MemoryStoreKey, string>> {
  return {
    personalShared: stores.personalShared,
    personalLocal: stores.personalLocal,
    projectShared: stores.projectShared,
    projectLocal: stores.projectLocal,
  };
}

async function incrementActiveStoreSessionCounts(args: {
  backend: MemoryBackend;
  stores: ResolvedStorePaths;
  hostId: string;
  projectId?: string;
}): Promise<{ metadata: StoreMetadata[]; warnings: string[] }> {
  const metadata: StoreMetadata[] = [];
  const warnings: string[] = [];
  for (const store of listActiveStores(args.stores)) {
    const result = await incrementStoreSessionCount({
      backend: args.backend,
      storeDir: store.path,
      context: {
        storeKey: store.key,
        hostId: args.hostId,
        projectId: args.projectId,
        sharedPortable: args.stores.sharedPortable,
      },
    });
    metadata.push(result.metadata);
    warnings.push(...result.warnings.map((warning) => `${store.key}/${warning}`));
  }
  return { metadata, warnings };
}

function latestMetadataTimestamp(metadata: StoreMetadata[], key: "lastDreamAt" | "lastMaintenanceAt"): string | null {
  return metadata
    .map((entry) => entry[key])
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? null;
}

function archiveStampFromTime(time: number): string {
  return new Date(time).toISOString().replace(/[:.]/g, "-");
}

async function refreshRecallRuntime(args: {
  currentRuntime: CurrentRuntime;
  backend: MemoryBackend;
  engine: MemoryEngine;
}): Promise<CurrentRuntime> {
  const loadedIndex = await loadRecallIndexFromStores(args.currentRuntime.stores, args.backend);
  const currentRuntime = {
    ...args.currentRuntime,
    recallIndexEntries: loadedIndex.entries,
    recallWarnings: loadedIndex.warnings,
  };
  args.engine.updateRecallIndexEntries(loadedIndex.entries, loadedIndex.counts, loadedIndex.warnings);
  return currentRuntime;
}

export async function prepareRecallRuntimeInjection(args: {
  currentRuntime: CurrentRuntime;
  backend: MemoryBackend;
  engine?: MemoryEngine;
  userPrompt: string;
}): Promise<{ currentRuntime: CurrentRuntime; reminder: string }> {
  const loadedIndex = await loadRecallIndexFromStores(args.currentRuntime.stores, args.backend);
  const currentRuntime: CurrentRuntime = {
    ...args.currentRuntime,
    recallIndexEntries: loadedIndex.entries,
    recallWarnings: loadedIndex.warnings,
  };
  const recall = currentRuntime.config.memory.recall;
  const selection = await selectRecallCandidates({
    userPrompt: args.userPrompt,
    entries: currentRuntime.recallIndexEntries,
    maxCandidates: recall.maxCandidates,
    maxInjected: recall.maxInjected,
  });
  const loaded = await loadSelectedRecallEntriesFromStores(selection.selected, args.backend);
  args.engine?.updateLoadedRecallEntries(loaded.entries);
  args.engine?.updateRecallIndexEntries(loadedIndex.entries, loadedIndex.counts, [...loadedIndex.warnings, ...loaded.warnings]);
  const reminder = renderRecallReminder(loaded.entries, recall.maxReminderChars).trim();
  args.engine?.noteRecallDebug(buildRecallDebugSnapshot({
    userPrompt: args.userPrompt,
    shortlist: selection.shortlist,
    selected: loaded.entries,
    reminder,
  }));
  return { currentRuntime, reminder };
}

export async function loadRecallIndexFromStores(stores: ResolvedStorePaths, backend: MemoryBackend): Promise<LoadedRecallIndex> {
  const entries: LoadedRecallIndexEntry[] = [];
  const counts: Partial<Record<MemoryStoreKey, number>> = {};
  const warnings: string[] = [];
  for (const store of listActiveStores(stores)) {
    const indexText = await backend.readText(join(store.path, "MEMORY.md"));
    if (indexText === null) {
      counts[store.key] = 0;
      continue;
    }

    const parsed = parseMemoryIndexWithWarnings(indexText);
    warnings.push(
      ...parsed.warnings.map(
        (warning) => `${store.key}/MEMORY.md:${warning.lineNumber}: ${warning.reason}: ${warning.line}`,
      ),
    );
    for (const indexEntry of parsed.entries) {
      entries.push({
        storeKind: store.kind,
        storeKey: store.key,
        storePath: store.path,
        title: indexEntry.title,
        fileName: indexEntry.fileName,
        hook: indexEntry.hook,
      });
    }
    counts[store.key] = parsed.entries.length;
  }
  return { entries, counts, warnings };
}

export async function loadSelectedRecallEntriesFromStores(
  selected: LoadedRecallIndexEntry[],
  backend: MemoryBackend,
): Promise<LoadedRecallEntries> {
  const entries: RecallEntry[] = [];
  const warnings: string[] = [];
  for (const indexEntry of selected) {
    if (!isSafeMemoryFileName(indexEntry.fileName)) {
      warnings.push(`${indexEntry.storeKey}/${indexEntry.fileName}: invalid memory file link target`);
      continue;
    }

    const memoryText = await backend.readText(join(indexEntry.storePath, indexEntry.fileName));
    if (memoryText === null) {
      warnings.push(`${indexEntry.storeKey}/${indexEntry.fileName}: selected memory file is missing`);
      continue;
    }

    try {
      const record = parseMemoryFile(memoryText);
      entries.push({
        storeKind: indexEntry.storeKind,
        title: indexEntry.title,
        fileName: indexEntry.fileName,
        hook: indexEntry.hook,
        description: record.description || indexEntry.title,
        body: record.body,
      });
    } catch (error) {
      warnings.push(`${indexEntry.storeKey}/${indexEntry.fileName}: failed to parse memory file: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { entries, warnings };
}
