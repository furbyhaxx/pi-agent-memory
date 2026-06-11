import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getAgentDir, hasProjectTrustInputs, ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { hostname } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import { createFsMemoryBackend, type MemoryBackend } from "./backend.ts";
import { loadMemoryConfig } from "./config.ts";
import { registerMemoryCommands } from "./commands.ts";
import { runDreamMaintenance, runDreamPlanningWithModelRouter, runStalenessVerificationWithModelRouter, shouldRunDream, type DreamMaintenanceResult } from "./dream.ts";
import { MemoryEngine, type MemoryStoreKey } from "./engine.ts";
import { normalizeGitRemote, resolveConfiguredProjectId, resolveHostId, resolveProjectFingerprint, resolveStableProjectId, suggestStableProjectId } from "./identity.ts";
import { isSafeMemoryFileName, parseMemoryFile, parseMemoryIndexWithWarnings } from "./memory-files.ts";
import { createNuBridge, type NuBridge } from "./nu-bridge.ts";
import { pruneActiveStores, reindexActiveStores, renderPruneReport, renderReindexReport } from "./maintenance.ts";
import { exchangeTextFromMessages, persistExchangeMemories, runMergeDecisionWithModelRouter, runSaveExtractionWithModelRouter } from "./persistence.ts";
import { escapeMemoryRuntimeText } from "./prompt-safety.ts";
import { buildRecallDebugSnapshot, enforceMaxReminderChars, recallMemoryKey, recallSourceLabel, renderRecallReminder, runRecallSelectionWithModelRouter, runRecallSynthesisWithModelRouter, sanitizeRecallEntriesForPrompt, selectRecallCandidates, type RecallEntry, type RecallIndexEntry } from "./recall.ts";
import { listActiveStores, resolveStorePaths, type ResolvedStorePaths } from "./stores.ts";
import { renderMemorySearchReport, searchMemoryStores } from "./search.ts";
import { incrementStoreSessionCount, readStoreMetadata, type StoreMetadata } from "./store-metadata.ts";
import type { MemoryActionName, PiAgentMemoryConfig } from "./types.ts";

export interface CurrentRuntime {
  config: PiAgentMemoryConfig;
  stores: ResolvedStorePaths;
  hostId: string;
  projectId?: string;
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
  const nu = createNuBridge(pi);
  let currentRuntime: CurrentRuntime | undefined;
  registerMemoryCommands(pi, engine, async (command, args, ctx) => {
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
        stalenessVerifier: buildStalenessVerifier({ currentRuntime, engine, ctx }),
      });
      currentRuntime = await refreshRecallRuntime({ currentRuntime, backend, engine });
      return renderPruneReport(result);
    }
    if (command === "memory:dream") {
      if (!currentRuntime) return "pi-agent-memory dream: no runtime state recorded yet.";
      const result = await executeDreamPass({ currentRuntime, backend, engine, ctx, transcriptDir: resolveCurrentSessionTranscriptDir(ctx) });
      currentRuntime = await refreshRecallRuntime({ currentRuntime, backend, engine });
      return renderDreamCommandReport(result);
    }
    return engine.renderCommandReport(command);
  });

  pi.on("project_trust", async (event, ctx) => {
    const agentDir = getAgentDir();
    const cwd = normalizeCwd(event.cwd);
    const currentRunDecision = resolveProjectTrustHandlerDecision({ agentDir, cwd });
    if (currentRunDecision) return currentRunDecision;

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
    currentRuntime = undefined;
    engine.clearRuntimeState();
    try {
      const agentDir = getAgentDir();
      const cwd = normalizeCwd(ctx.cwd);
      const projectTrusted = resolveEffectiveProjectTrust({ agentDir, cwd });
      const configResult = loadMemoryConfig(cwd, agentDir, { projectTrusted });
      const hostId = resolveHostId({ configuredHostId: configResult.config.memory.hostId, hostname: hostname() });
      const normalizedRemote = resolveGitOrigin(cwd);
      const projectFingerprint = resolveProjectFingerprint({ normalizedRemote, cwd });
      const projectRegistryWarnings: string[] = [];
      const projectId = resolveRuntimeProjectId({
        agentDir,
        projectTrusted,
        configuredProjectId: configResult.config.memory.projectId,
        projectFingerprint,
        cwd,
        warnings: projectRegistryWarnings,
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
        configWarnings: [...configResult.warnings, ...projectRegistryWarnings],
        activeStorePaths: toActiveStorePaths(stores),
        indexedRecallEntryCounts: loadedIndex.counts,
        recallWarnings,
        recall: configResult.config.memory.recall,
        dream: configResult.config.memory.dream,
        modelChains: configResult.config.memory.modelChains,
        modelUsage: {},
        lastDreamAt: latestMetadataTimestamp(storeMetadata.metadata, "lastDreamAt") ?? undefined,
      });
      engine.updateRecallIndexEntries(loadedIndex.entries, loadedIndex.counts, recallWarnings);
      engine.updateLoadedRecallEntries([]);
      currentRuntime = { config: configResult.config, stores, hostId, projectId, recallIndexEntries: loadedIndex.entries, recallWarnings };
      if (isDreamDue({ metadata: storeMetadata.metadata, config: configResult.config, nowMs: engine.getNow() })) {
        const result = await executeDreamPass({ currentRuntime, backend, engine, ctx, transcriptDir: resolveCurrentSessionTranscriptDir(ctx) });
        currentRuntime = await refreshRecallRuntime({ currentRuntime, backend, engine });
        if (ctx.hasUI) ctx.ui.setStatus("pi-agent-memory", `dream completed: ${result.source}`);
      }
    } catch (error) {
      currentRuntime = undefined;
      engine.clearRuntimeState();
      reportHookError(ctx, "session_start", error);
    }
  });

  pi.on("before_agent_start", async (event, ctx) => {
    if (!currentRuntime) return undefined;
    const prepared = await prepareRecallRuntimeInjection({
      currentRuntime,
      backend,
      engine,
      userPrompt: event.prompt,
      sessionModelRef: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined,
      modelRegistry: ctx.modelRegistry,
      signal: ctx.signal,
      now: () => engine.getNow(),
    });
    currentRuntime = prepared.currentRuntime;
    if (!prepared.reminder) return undefined;

    const injectedEntries = engine.getRecallEntries();
    if (nu.ready && injectRecallViaNuBridge(nu, injectedEntries, currentRuntime.hostId)) {
      return undefined;
    }
    return {
      systemPrompt: `${event.systemPrompt}\n\n<memory-runtime>\n${escapeMemoryRuntimeText(prepared.reminder)}\n</memory-runtime>`,
    };
  });

  pi.on("agent_end", async (event, ctx) => {
    try {
      if (!currentRuntime) return undefined;
      const saveExtractionChain = currentRuntime.config.memory.modelChains.saveExtraction;
      const mergeDecisionChain = currentRuntime.config.memory.modelChains.mergeDecision;
      const sessionModelRef = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
      const llmExtractor = canRouteModelAction(saveExtractionChain, sessionModelRef, ctx.modelRegistry)
        ? async () => runSaveExtractionWithModelRouter({
          exchangeText: exchangeTextFromMessages(event.messages),
          configuredChain: saveExtractionChain,
          sessionModelRef,
          modelRegistry: ctx.modelRegistry,
          signal: ctx.signal,
          now: () => engine.getNow(),
        })
        : undefined;
      const outcome = await persistExchangeMemories({
        backend,
        stores: currentRuntime.stores,
        hostId: currentRuntime.hostId,
        projectId: currentRuntime.projectId,
        archiveStamp: archiveStampFromTime(engine.getNow()),
        messages: event.messages,
        llmExtractor,
        mergeDecisionRunner: canRouteModelAction(mergeDecisionChain, sessionModelRef, ctx.modelRegistry)
          ? (prompt) => runMergeDecisionWithModelRouter({
            prompt,
            configuredChain: mergeDecisionChain,
            sessionModelRef,
            modelRegistry: ctx.modelRegistry!,
            signal: ctx.signal,
            now: () => engine.getNow(),
          })
          : undefined,
      });
      engine.notePersistenceOutcome(outcome);
      noteModelUsageFromOutcome(engine, "saveExtraction", saveExtractionChain, outcome);
      if ((outcome.mergeDecisionCount ?? 0) > 0 || outcome.mergeDecisionUsedModelRef) {
        noteModelUsageFromOutcome(engine, "mergeDecision", mergeDecisionChain, {
          source: outcome.mergeDecisionUsedModelRef ? "llm" : "deterministic-fallback",
          usedModelRef: outcome.mergeDecisionUsedModelRef,
          usedSessionFallback: outcome.mergeDecisionUsedSessionFallback,
          warnings: outcome.warnings.filter((warning) => warning.includes("mergeDecision")),
        });
      }
      currentRuntime = await refreshRecallRuntime({ currentRuntime, backend, engine });
      const metadata = await readActiveStoreMetadata({ backend, stores: currentRuntime.stores });
      if (isDreamDue({ metadata: metadata.metadata, config: currentRuntime.config, nowMs: engine.getNow() })) {
        const dream = await executeDreamPass({ currentRuntime, backend, engine, ctx, transcriptDir: resolveCurrentSessionTranscriptDir(ctx) });
        currentRuntime = await refreshRecallRuntime({ currentRuntime, backend, engine });
        if (ctx.hasUI) ctx.ui.setStatus("pi-agent-memory", `dream completed: ${dream.source}`);
      }
      if (ctx.hasUI && outcome.created + outcome.updated > 0) {
        ctx.ui.setStatus("pi-agent-memory", `memory saved: ${outcome.created} created, ${outcome.updated} updated`);
      }

      // Surface persistence outcome through the nu: bridge when available.
      if (nu.ready && (outcome.created > 0 || outcome.updated > 0)) {
        nu.reminder({
          text: [
            "pi-agent-memory persisted memories from this exchange.",
            `${outcome.created} created, ${outcome.updated} updated, ${outcome.skipped} skipped (source: ${outcome.source}).`,
            `Review any created or updated files under the active memory stores.`,
          ].join(" "),
          options: { dedupeKey: "pi-agent-memory:last-persistence", ttlTurns: 1 },
        });
      }

      return undefined;
    } catch (error) {
      reportHookError(ctx, "agent_end", error);
      return undefined;
    }
  });
}

export function resolveProjectTrustHandlerDecision(args: {
  agentDir: string;
  cwd: string;
  argv?: readonly string[];
  trustStore?: Pick<ProjectTrustStore, "get">;
}): { trusted: "yes" | "no"; remember: boolean } | null {
  const cliOverride = resolveProjectTrustOverride(args.argv ?? process.argv.slice(2));
  if (cliOverride !== undefined) return { trusted: cliOverride ? "yes" : "no", remember: false };

  const remembered = (args.trustStore ?? new ProjectTrustStore(args.agentDir)).get(args.cwd);
  if (remembered !== null) return { trusted: remembered ? "yes" : "no", remember: true };
  return null;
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

export function resolveCurrentSessionTranscriptDir(ctx: Pick<ExtensionContext, "sessionManager">): string | undefined {
  const sessionFile = ctx.sessionManager.getSessionFile();
  return sessionFile ? dirname(sessionFile) : ctx.sessionManager.getSessionDir();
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

export function resolveRuntimeProjectId(args: {
  agentDir: string;
  projectTrusted: boolean;
  configuredProjectId?: string;
  projectFingerprint: string;
  cwd: string;
  warnings?: string[];
}): string | undefined {
  if (!args.projectTrusted) return undefined;
  return args.configuredProjectId
    ? resolveConfiguredProjectId(args.configuredProjectId)
    : resolveStableProjectId({
      registryPath: join(args.agentDir, "pi-agent-memory", "registry", "projects.json"),
      fingerprint: args.projectFingerprint,
      suggestedId: suggestStableProjectId({ fingerprint: args.projectFingerprint, cwd: args.cwd }),
      warnings: args.warnings,
    });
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
    try {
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
    } catch (error) {
      warnings.push(`${store.key}/failed to update session metadata: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { metadata, warnings };
}

function latestMetadataTimestamp(metadata: StoreMetadata[], key: "lastDreamAt" | "lastMaintenanceAt"): string | null {
  return metadata
    .map((entry) => entry[key])
    .filter((value): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)))
    .sort()
    .at(-1) ?? null;
}

function archiveStampFromTime(time: number): string {
  return new Date(time).toISOString().replace(/[:.]/g, "-");
}

export function canRouteModelAction(configuredChain: string[], sessionModelRef: string | undefined, modelRegistry: unknown): boolean {
  return Boolean(modelRegistry && (configuredChain.length > 0 || sessionModelRef));
}

function reportHookError(ctx: Pick<ExtensionContext, "hasUI" | "ui">, hook: "session_start" | "agent_end", error: unknown): void {
  const message = `${hook} failed: ${error instanceof Error ? error.message : String(error)}`;
  console.warn(`[pi-agent-memory] ${message}`);
  if (!ctx.hasUI) return;
  try {
    ctx.ui.setStatus("pi-agent-memory", message);
  } catch (statusError) {
    console.warn(`[pi-agent-memory] failed to report ${hook} error: ${statusError instanceof Error ? statusError.message : String(statusError)}`);
  }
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
  sessionModelRef?: string;
  modelRegistry?: ExtensionContext["modelRegistry"];
  signal?: AbortSignal;
  now?: () => number;
  recallSelectionRunner?: (candidates: LoadedRecallIndexEntry[]) => Promise<{ fileNames?: string[]; memoryKeys?: string[]; usedModelRef?: string; usedSessionFallback?: boolean }>;
  recallSynthesisRunner?: (selected: RecallEntry[]) => Promise<{ text: string; usedModelRef?: string; usedSessionFallback?: boolean }>;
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
  let selected = selection.selected;
  const warnings = [...loadedIndex.warnings];
  const selectionChain = currentRuntime.config.memory.modelChains.recallSelection;
  const selectionRunner = args.recallSelectionRunner ?? (canRouteModelAction(selectionChain, args.sessionModelRef, args.modelRegistry)
    ? (candidates: LoadedRecallIndexEntry[]) => runRecallSelectionWithModelRouter({
      userPrompt: args.userPrompt,
      candidates,
      configuredChain: selectionChain,
      sessionModelRef: args.sessionModelRef,
      modelRegistry: args.modelRegistry!,
      signal: args.signal,
      now: args.now,
    })
    : undefined);
  if (selectionRunner && selection.shortlist.length > 0) {
    try {
      const modelSelection = await selectionRunner(selection.shortlist.map((item) => item.entry));
      const selectedNames = new Set([...(modelSelection.memoryKeys ?? []), ...(modelSelection.fileNames ?? [])]);
      const modelSelected = selection.shortlist
        .map((item) => item.entry)
        .filter((entry) => selectedNames.has(recallMemoryKey(entry)) || selectedNames.has(entry.fileName))
        .slice(0, recall.maxInjected);
      if (modelSelected.length > 0) selected = modelSelected;
      args.engine?.noteModelUsage("recallSelection", {
        usedModelRef: modelSelection.usedModelRef,
        usedSessionFallback: modelSelection.usedSessionFallback,
        fallback: false,
      });
    } catch (error) {
      const reason = `recallSelection model failed; used deterministic fallback: ${error instanceof Error ? error.message : String(error)}`;
      warnings.push(reason);
      args.engine?.noteModelUsage("recallSelection", { fallback: true, fallbackReason: reason });
    }
  } else {
    args.engine?.noteModelUsage("recallSelection", { fallback: true, fallbackReason: "recallSelection chain not configured; used deterministic selection" });
  }

  const loaded = await loadSelectedRecallEntriesFromStores(selected, args.backend);
  warnings.push(...loaded.warnings);
  args.engine?.updateLoadedRecallEntries(loaded.entries);
  args.engine?.updateRecallIndexEntries(loadedIndex.entries, loadedIndex.counts, warnings);

  let reminder = renderRecallReminder(loaded.entries, recall.maxReminderChars, { hostId: currentRuntime.hostId }).trim();
  const synthesisChain = currentRuntime.config.memory.modelChains.recallSynthesis;
  const synthesisRunner = args.recallSynthesisRunner ?? (canRouteModelAction(synthesisChain, args.sessionModelRef, args.modelRegistry)
    ? (selectedEntries: RecallEntry[]) => runRecallSynthesisWithModelRouter({
      userPrompt: args.userPrompt,
      entries: selectedEntries,
      configuredChain: synthesisChain,
      sessionModelRef: args.sessionModelRef,
      modelRegistry: args.modelRegistry!,
      signal: args.signal,
      now: args.now,
      hostId: currentRuntime.hostId,
    })
    : undefined);
  if (synthesisRunner && loaded.entries.length > 0) {
    try {
      const synthesized = await synthesisRunner(sanitizeRecallEntriesForPrompt(loaded.entries));
      reminder = enforceMaxReminderChars(synthesized.text, recall.maxReminderChars).trim();
      args.engine?.noteModelUsage("recallSynthesis", {
        usedModelRef: synthesized.usedModelRef,
        usedSessionFallback: synthesized.usedSessionFallback,
        fallback: false,
      });
    } catch (error) {
      const reason = `recallSynthesis model failed; used deterministic fallback: ${error instanceof Error ? error.message : String(error)}`;
      warnings.push(reason);
      args.engine?.noteModelUsage("recallSynthesis", { fallback: true, fallbackReason: reason });
      args.engine?.updateRecallIndexEntries(loadedIndex.entries, loadedIndex.counts, warnings);
    }
  } else {
    args.engine?.noteModelUsage("recallSynthesis", { fallback: true, fallbackReason: "recallSynthesis chain not configured; used deterministic synthesis" });
  }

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
    try {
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
          source: `${store.key} (${store.path})`,
          storePath: store.path,
          title: indexEntry.title,
          fileName: indexEntry.fileName,
          hook: indexEntry.hook,
        });
      }
      counts[store.key] = parsed.entries.length;
    } catch (error) {
      counts[store.key] = 0;
      warnings.push(`${store.key}/MEMORY.md: failed to read index: ${error instanceof Error ? error.message : String(error)}`);
    }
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

    let memoryText: string | null;
    try {
      memoryText = await backend.readText(join(indexEntry.storePath, indexEntry.fileName));
    } catch (error) {
      warnings.push(`${indexEntry.storeKey}/${indexEntry.fileName}: failed to read selected memory file: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (memoryText === null) {
      warnings.push(`${indexEntry.storeKey}/${indexEntry.fileName}: selected memory file is missing`);
      continue;
    }

    try {
      const record = parseMemoryFile(memoryText);
      entries.push({
        storeKind: indexEntry.storeKind,
        storeKey: indexEntry.storeKey,
        source: indexEntry.source,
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

async function executeDreamPass(args: {
  currentRuntime: CurrentRuntime;
  backend: MemoryBackend;
  engine: MemoryEngine;
  ctx: Pick<ExtensionContext, "model" | "modelRegistry" | "signal">;
  transcriptDir?: string;
}): Promise<DreamMaintenanceResult> {
  const dreamChain = args.currentRuntime.config.memory.modelChains.dream;
  const result = await runDreamMaintenance({
    backend: args.backend,
    stores: args.currentRuntime.stores,
    hostId: args.currentRuntime.hostId,
    projectId: args.currentRuntime.projectId,
    now: () => args.engine.getNow(),
    transcriptDir: args.transcriptDir,
    dreamPlanner: canRouteModelAction(dreamChain, args.ctx.model ? `${args.ctx.model.provider}/${args.ctx.model.id}` : undefined, args.ctx.modelRegistry)
      ? (prompt) => runDreamPlanningWithModelRouter({
        prompt,
        configuredChain: dreamChain,
        sessionModelRef: args.ctx.model ? `${args.ctx.model.provider}/${args.ctx.model.id}` : undefined,
        modelRegistry: args.ctx.modelRegistry,
        signal: args.ctx.signal,
        now: () => args.engine.getNow(),
      })
      : undefined,
    stalenessVerifier: buildStalenessVerifier({ currentRuntime: args.currentRuntime, engine: args.engine, ctx: args.ctx }),
  });
  args.engine.noteDreamOutcome(result);
  noteModelUsageFromOutcome(args.engine, "dream", dreamChain, result);
  return result;
}

function buildStalenessVerifier(args: {
  currentRuntime: CurrentRuntime;
  engine: MemoryEngine;
  ctx: Pick<ExtensionContext, "model" | "modelRegistry" | "signal">;
}) {
  const chain = args.currentRuntime.config.memory.modelChains.stalenessVerification;
  const sessionModelRef = args.ctx.model ? `${args.ctx.model.provider}/${args.ctx.model.id}` : undefined;
  if (!canRouteModelAction(chain, sessionModelRef, args.ctx.modelRegistry)) return undefined;
  return async (prompt: string) => {
    try {
      const result = await runStalenessVerificationWithModelRouter({
        prompt,
        configuredChain: chain,
        sessionModelRef,
        modelRegistry: args.ctx.modelRegistry!,
        signal: args.ctx.signal,
        now: () => args.engine.getNow(),
      });
      assertValidStalenessVerificationResult(result.text);
      args.engine.noteModelUsage("stalenessVerification", {
        usedModelRef: result.usedModelRef,
        usedSessionFallback: result.usedSessionFallback,
        fallback: false,
      });
      return result;
    } catch (error) {
      args.engine.noteModelUsage("stalenessVerification", {
        fallback: true,
        fallbackReason: `stalenessVerification model failed closed; archive skipped: ${error instanceof Error ? error.message : String(error)}`,
      });
      throw error;
    }
  };
}

function assertValidStalenessVerificationResult(raw: string): void {
  const parsed = parseJsonObject(raw);
  if (!isRecord(parsed)) throw new Error("stalenessVerification did not return an object");
  if (parsed.archive !== true && parsed.archive !== false && parsed.stale !== true && parsed.stale !== false) {
    throw new Error("stalenessVerification did not return archive boolean");
  }
}

function parseJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i) ?? trimmed.match(/(\{[\s\S]*\})/);
    if (!match) throw new Error("stalenessVerification returned invalid JSON");
    return JSON.parse(match[1]);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function noteModelUsageFromOutcome(
  engine: MemoryEngine,
  action: MemoryActionName,
  configuredChain: string[],
  outcome: { source?: string; usedModelRef?: string; usedSessionFallback?: boolean; warnings?: string[] },
): void {
  if (outcome.usedModelRef) {
    engine.noteModelUsage(action, {
      usedModelRef: outcome.usedModelRef,
      usedSessionFallback: outcome.usedSessionFallback,
      fallback: false,
    });
    return;
  }
  const reason = outcome.source?.includes("fallback")
    ? (outcome.warnings?.[0] ?? `${action} model failed; used deterministic fallback`)
    : configuredChain.length === 0
      ? `${action} chain not configured; used deterministic behavior`
      : `${action} model unavailable; used deterministic fallback`;
  engine.noteModelUsage(action, { fallback: true, fallbackReason: reason });
}

async function readActiveStoreMetadata(args: {
  backend: MemoryBackend;
  stores: ResolvedStorePaths;
}): Promise<{ metadata: StoreMetadata[]; warnings: string[] }> {
  const metadata: StoreMetadata[] = [];
  const warnings: string[] = [];
  for (const store of listActiveStores(args.stores)) {
    try {
      const result = await readStoreMetadata({ backend: args.backend, storeDir: store.path });
      if (result.metadata) metadata.push(result.metadata);
      warnings.push(...result.warnings.map((warning) => `${store.key}/${warning}`));
    } catch (error) {
      warnings.push(`${store.key}/failed to read store metadata: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { metadata, warnings };
}

/** Inject recall entries through pi-agent-system's `nu:` event bridge. Returns true when the bridge was used. */
function injectRecallViaNuBridge(nu: NuBridge, entries: RecallEntry[], hostId?: string): boolean {
  if (entries.length === 0) return false;

  let injected = 0;
  for (const entry of entries) {
    nu.memory({
      text: `[${recallMemoryKey(entry)}; ${recallSourceLabel(entry)}; ${entry.storeKind}] ${entry.description}: ${entry.body}`,
      key: recallMemoryKey(entry),
    });
    injected += 1;
  }

  // Attach a single steering reminder so the model knows what it's looking at and how to treat it.
  const hostLabel = hostId ? ` (host-local memories reference host ${hostId})` : "";
  nu.reminder({
    text: [
      `pi-agent-memory recalled ${injected} memor${injected === 1 ? "y" : "ies"} for this turn.`,
      "Memories are background context — verify file paths, flags, and configuration references before relying on them.",
      `Shared memories are portable across hosts. Host-local memories are machine-specific.${hostLabel}`,
    ].join(" "),
    options: { dedupeKey: "pi-agent-memory:recall-context", ttlTurns: 1 },
  });

  return true;
}

function isDreamDue(args: { metadata: StoreMetadata[]; config: PiAgentMemoryConfig; nowMs: number }): boolean {
  const dream = args.config.memory.dream;
  return args.metadata.some((metadata) => shouldRunDream({
    nowMs: args.nowMs,
    lastDreamAtMs: timestampMsOrZero(metadata.lastDreamAt),
    sessionCountSinceLastDream: metadata.sessionCountSinceLastDream,
    mutationCountSinceLastDream: metadata.mutationCountSinceLastDream,
    minHoursBetweenRuns: dream.minHoursBetweenRuns,
    minSessions: dream.minSessions,
    minMutations: dream.minMutations,
  }));
}

function timestampMsOrZero(timestamp: string | null | undefined): number {
  if (!timestamp) return 0;
  const parsed = Date.parse(timestamp);
  return Number.isFinite(parsed) ? parsed : 0;
}

function renderDreamCommandReport(result: DreamMaintenanceResult): string {
  const archived = result.results.reduce((total, store) => total + store.archivedFiles.length, 0);
  return [
    "pi-agent-memory dream",
    `- source: ${result.source}`,
    `- lastDreamAt: ${result.dreamAt}`,
    `- archivedFiles: ${archived}`,
    `- warnings: ${result.warnings.length}`,
    ...result.warnings.map((warning) => `  warning: ${warning}`),
  ].join("\n");
}
