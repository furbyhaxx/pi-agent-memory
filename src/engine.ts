import type { DreamMaintenanceResult } from "./dream.ts";
import type { PersistenceOutcome } from "./persistence.ts";
import type { RecallDebugSnapshot, RecallEntry, RecallIndexEntry } from "./recall.ts";
import type { MemoryActionName, MemoryDreamConfig, MemoryModelChains, MemoryRecallConfig } from "./types.ts";

export type MemoryStoreKey = "personalShared" | "personalLocal" | "projectShared" | "projectLocal";

export interface MemoryModelUsageSnapshot {
  usedModelRef?: string;
  usedSessionFallback?: boolean;
  fallback: boolean;
  fallbackReason?: string;
  at: string;
}

export interface MemoryRuntimeState {
  cwd: string;
  hostId: string;
  projectFingerprint: string;
  projectId?: string;
  projectTrusted: boolean;
  sharedPortable: boolean;
  configSources: string[];
  activeStorePaths: Partial<Record<MemoryStoreKey, string>>;
  indexedRecallEntryCounts: Partial<Record<MemoryStoreKey, number>>;
  recallWarnings: string[];
  configWarnings?: string[];
  recall: MemoryRecallConfig;
  dream: MemoryDreamConfig;
  modelChains: MemoryModelChains;
  modelUsage: Partial<Record<MemoryActionName, MemoryModelUsageSnapshot>>;
  lastDreamAt?: string;
  lastDream?: DreamMaintenanceResult;
  lastPersistence?: PersistenceOutcome;
}

export class MemoryEngine {
  private lastRecallDebug: RecallDebugSnapshot | undefined;
  private runtimeState: MemoryRuntimeState | undefined;
  private recallIndexEntries: RecallIndexEntry[] = [];
  private recallEntries: RecallEntry[] = [];
  private readonly now: () => number;

  constructor(args: { now?: () => number } = {}) {
    this.now = args.now ?? (() => Date.now());
  }

  noteRuntimeState(state: MemoryRuntimeState): void {
    this.runtimeState = state;
  }

  clearRuntimeState(): void {
    this.lastRecallDebug = undefined;
    this.runtimeState = undefined;
    this.recallIndexEntries = [];
    this.recallEntries = [];
  }

  updateRecallIndexEntries(entries: RecallIndexEntry[], counts: Partial<Record<MemoryStoreKey, number>>, warnings: string[] = []): void {
    this.recallIndexEntries = [...entries];
    if (this.runtimeState) {
      this.runtimeState = {
        ...this.runtimeState,
        indexedRecallEntryCounts: { ...counts },
        recallWarnings: [...warnings],
      };
    }
  }

  updateLoadedRecallEntries(entries: RecallEntry[]): void {
    this.recallEntries = [...entries];
  }

  getRecallIndexEntries(): RecallIndexEntry[] {
    return [...this.recallIndexEntries];
  }

  getRecallEntries(): RecallEntry[] {
    return [...this.recallEntries];
  }

  noteRecallDebug(snapshot: RecallDebugSnapshot): void {
    this.lastRecallDebug = snapshot;
  }

  notePersistenceOutcome(outcome: PersistenceOutcome): void {
    if (this.runtimeState) {
      this.runtimeState = {
        ...this.runtimeState,
        lastPersistence: outcome,
      };
    }
  }

  noteDreamOutcome(outcome: DreamMaintenanceResult): void {
    if (this.runtimeState) {
      this.runtimeState = {
        ...this.runtimeState,
        ...(outcome.source === "deterministic-fallback" ? {} : { lastDreamAt: outcome.dreamAt }),
        lastDream: outcome,
      };
    }
  }

  noteModelUsage(action: MemoryActionName, usage: Omit<MemoryModelUsageSnapshot, "at"> & { at?: string }): void {
    if (this.runtimeState) {
      this.runtimeState = {
        ...this.runtimeState,
        modelUsage: {
          ...this.runtimeState.modelUsage,
          [action]: {
            ...usage,
            at: usage.at ?? new Date(this.now()).toISOString(),
          },
        },
      };
    }
  }

  getRecallDebug(): RecallDebugSnapshot | undefined {
    return this.lastRecallDebug;
  }

  getRuntimeState(): MemoryRuntimeState | undefined {
    return this.runtimeState;
  }

  shouldUseProjectMemory(args: { trustedProject: boolean; projectId?: string }): boolean {
    return args.trustedProject && Boolean(args.projectId);
  }

  renderCommandReport(command: string): string {
    switch (command) {
      case "memory:status":
        return this.renderStatusReport();
      case "memory:inspect":
        return this.renderInspectReport();
      case "memory:search":
        return this.renderSearchReport();
      case "memory:recall-debug":
        return this.renderRecallDebugReport();
      case "memory:dream":
        return this.renderDreamReport();
      case "memory:reindex":
        return this.renderRuntimeActionUnavailable("reindex");
      case "memory:prune":
        return this.renderRuntimeActionUnavailable("prune");
      case "memory:project-id":
        return this.renderProjectIdReport();
      case "memory:models":
        return this.renderModelsReport();
      case "memory:config":
        return this.renderConfigReport();
      default:
        return `Unknown pi-agent-memory command: ${command}`;
    }
  }

  renderStatusReport(): string {
    if (!this.runtimeState) return "pi-agent-memory status: no runtime state recorded yet.";
    return [
      "pi-agent-memory status",
      `- hostId: ${this.runtimeState.hostId}`,
      `- projectId: ${this.runtimeState.projectId ?? "(none)"}`,
      `- projectMemory: ${this.runtimeState.projectTrusted ? "enabled" : "disabled (project trust not granted by pi-agent-memory)"}`,
      `- sharedPortable: ${this.runtimeState.sharedPortable}`,
      `- indexedRecallEntries: ${sumCounts(this.runtimeState.indexedRecallEntryCounts)}`,
      `- selectedRecallBodies: ${this.recallEntries.length}`,
      `- recallWarnings: ${this.runtimeState.recallWarnings.length}`,
      `- configWarnings: ${this.runtimeState.configWarnings?.length ?? 0}`,
      "- activeStores:",
      ...formatStoreLines(this.runtimeState),
      `- lastDreamAt: ${this.runtimeState.lastDreamAt ?? "(never)"}`,
      `- lastDream: ${formatDreamOutcome(this.runtimeState.lastDream)}`,
      `- lastPersistence: ${formatPersistenceOutcome(this.runtimeState.lastPersistence)}`,
    ].join("\n");
  }

  renderInspectReport(): string {
    return [
      "pi-agent-memory inspect",
      "Current in-memory runtime snapshot (report-only; no files are changed):",
      JSON.stringify(
        {
          runtime: this.runtimeState ?? null,
          indexedRecallEntriesLoaded: this.recallIndexEntries.length,
          selectedRecallBodiesLoaded: this.recallEntries.length,
          recallDebugAvailable: Boolean(this.lastRecallDebug),
          modelUsage: this.runtimeState?.modelUsage ?? {},
        },
        null,
        2,
      ),
    ].join("\n");
  }

  renderRecallDebugReport(): string {
    if (!this.lastRecallDebug) return "No recall-debug snapshot is available yet.";
    return [
      "pi-agent-memory recall-debug",
      `- prompt: ${this.lastRecallDebug.prompt}`,
      `- shortlist: ${this.lastRecallDebug.shortlist.map((entry) => `${entry.memoryKey ?? entry.fileName} (${entry.score})`).join(", ") || "(none)"}`,
      `- selected: ${this.lastRecallDebug.selected.join(", ") || "(none)"}`,
      "- reminder:",
      this.lastRecallDebug.reminder || "(empty)",
      "- runtimeWarnings:",
      ...(this.runtimeState?.recallWarnings.length ? this.runtimeState.recallWarnings.map((warning) => `  - ${warning}`) : ["  - (none)"]),
    ].join("\n");
  }

  renderProjectIdReport(): string {
    if (!this.runtimeState) return "pi-agent-memory project-id: no runtime state recorded yet.";
    return [
      "pi-agent-memory project-id",
      `- cwd: ${this.runtimeState.cwd}`,
      `- fingerprint: ${this.runtimeState.projectFingerprint}`,
      `- projectId: ${this.runtimeState.projectId ?? "(none)"}`,
      `- projectMemoryTrusted: ${this.runtimeState.projectTrusted}`,
    ].join("\n");
  }

  renderModelsReport(): string {
    if (!this.runtimeState) return "pi-agent-memory models: no runtime state recorded yet.";
    return [
      "pi-agent-memory models",
      ...Object.entries(this.runtimeState.modelChains).map(([action, chain]) => {
        const usage = this.runtimeState?.modelUsage[action as MemoryActionName];
        return `- ${action}: ${chain.length > 0 ? chain.join(" -> ") : "(session model fallback only)"}${usage ? `; ${formatModelUsage(usage)}` : "; lastUsed=(none)"}`;
      }),
    ].join("\n");
  }

  renderConfigReport(): string {
    if (!this.runtimeState) return "pi-agent-memory config: no runtime state recorded yet.";
    return [
      "pi-agent-memory config",
      `- sources: ${this.runtimeState.configSources.join(", ") || "(defaults only)"}`,
      `- recall.maxCandidates: ${this.runtimeState.recall.maxCandidates}`,
      `- recall.maxInjected: ${this.runtimeState.recall.maxInjected}`,
      `- recall.maxReminderChars: ${this.runtimeState.recall.maxReminderChars}`,
      `- recallWarnings: ${this.runtimeState.recallWarnings.length}`,
      `- configWarnings: ${this.runtimeState.configWarnings?.length ?? 0}`,
      `- dream.minHoursBetweenRuns: ${this.runtimeState.dream.minHoursBetweenRuns}`,
      `- dream.minMutations: ${this.runtimeState.dream.minMutations}`,
      `- dream.minSessions: ${this.runtimeState.dream.minSessions}`,
      `- sharedPortable: ${this.runtimeState.sharedPortable}`,
    ].join("\n");
  }

  getNow(): number {
    return this.now();
  }

  private renderSearchReport(): string {
    const indexed = this.recallIndexEntries.length || sumCounts(this.runtimeState?.indexedRecallEntryCounts ?? {});
    return [
      "pi-agent-memory search",
      "Usage: /memory:search <query>",
      `Indexed recall entries currently loaded: ${indexed}`,
    ].join("\n");
  }

  private renderRuntimeActionUnavailable(action: "reindex" | "prune"): string {
    return [
      `pi-agent-memory ${action}`,
      `Manual ${action} requires the extension runtime so active stores can be read and updated.`,
    ].join("\n");
  }

  private renderDreamReport(): string {
    if (!this.runtimeState) return "pi-agent-memory dream: no runtime state recorded yet.";
    if (!this.runtimeState.lastDream) {
      return [
        "pi-agent-memory dream maintenance",
        "No dream pass has completed in this runtime yet.",
        `Selected recall bodies loaded from the last recall: ${this.recallEntries.length}`,
      ].join("\n");
    }
    const archived = this.runtimeState.lastDream.results.reduce((total, store) => total + store.archivedFiles.length, 0);
    return [
      "pi-agent-memory dream maintenance",
      `- last dream source: ${this.runtimeState.lastDream.source}`,
      `- lastDreamAt: ${this.runtimeState.lastDream.dreamAt}`,
      `- archivedFiles: ${archived}`,
      `- warnings: ${this.runtimeState.lastDream.warnings.length}`,
    ].join("\n");
  }
}

function sumCounts(counts: Partial<Record<MemoryStoreKey, number>>): number {
  return Object.values(counts).reduce((total, value) => total + (value ?? 0), 0);
}

function formatStoreLines(state: MemoryRuntimeState): string[] {
  const lines = (Object.entries(state.activeStorePaths) as Array<[MemoryStoreKey, string | undefined]>)
    .filter((entry): entry is [MemoryStoreKey, string] => Boolean(entry[1]))
    .map(([key, path]) => `  - ${key}: ${path} (${state.indexedRecallEntryCounts[key] ?? 0} indexed recall entries)`);
  return lines.length > 0 ? lines : ["  - (none)"];
}

function formatPersistenceOutcome(outcome: PersistenceOutcome | undefined): string {
  if (!outcome) return "(none)";
  const model = outcome.usedModelRef ? ` via ${outcome.usedModelRef}${outcome.usedSessionFallback ? " (session fallback)" : ""}` : "";
  return `${outcome.source}${model}, ${outcome.created} created, ${outcome.updated} updated, ${outcome.skipped} skipped`;
}

function formatDreamOutcome(outcome: DreamMaintenanceResult | undefined): string {
  if (!outcome) return "(none)";
  const model = outcome.usedModelRef ? ` via ${outcome.usedModelRef}${outcome.usedSessionFallback ? " (session fallback)" : ""}` : "";
  const archived = outcome.results.reduce((total, store) => total + store.archivedFiles.length, 0);
  return `${outcome.source}${model}, ${archived} archived, ${outcome.warnings.length} warnings`;
}

function formatModelUsage(usage: MemoryModelUsageSnapshot): string {
  if (usage.fallback) {
    return `lastUsed=(fallback); fallback=${usage.fallbackReason ?? "deterministic"}; at=${usage.at}`;
  }
  return `lastUsed=${usage.usedModelRef ?? "(unknown)"}${usage.usedSessionFallback ? " (session fallback)" : ""}; at=${usage.at}`;
}
