import type { PersistenceOutcome } from "./persistence.ts";
import type { RecallDebugSnapshot, RecallEntry, RecallIndexEntry } from "./recall.ts";
import type { MemoryDreamConfig, MemoryModelChains, MemoryRecallConfig } from "./types.ts";

export type MemoryStoreKey = "personalShared" | "personalLocal" | "projectShared" | "projectLocal";

export interface MemoryRuntimeState {
  cwd: string;
  hostId: string;
  projectFingerprint: string;
  projectId: string;
  projectTrusted: boolean;
  sharedPortable: boolean;
  configSources: string[];
  activeStorePaths: Partial<Record<MemoryStoreKey, string>>;
  indexedRecallEntryCounts: Partial<Record<MemoryStoreKey, number>>;
  recallWarnings: string[];
  recall: MemoryRecallConfig;
  dream: MemoryDreamConfig;
  modelChains: MemoryModelChains;
  lastDreamAt?: string;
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
        return this.renderReportOnlyAction("dream maintenance");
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
      `- projectId: ${this.runtimeState.projectId}`,
      `- projectMemory: ${this.runtimeState.projectTrusted ? "enabled" : "disabled (project trust not granted by pi-agent-memory)"}`,
      `- sharedPortable: ${this.runtimeState.sharedPortable}`,
      `- indexedRecallEntries: ${sumCounts(this.runtimeState.indexedRecallEntryCounts)}`,
      `- selectedRecallBodies: ${this.recallEntries.length}`,
      `- recallWarnings: ${this.runtimeState.recallWarnings.length}`,
      "- activeStores:",
      ...formatStoreLines(this.runtimeState),
      `- lastDreamAt: ${this.runtimeState.lastDreamAt ?? "(never)"}`,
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
      `- shortlist: ${this.lastRecallDebug.shortlist.map((entry) => `${entry.fileName} (${entry.score})`).join(", ") || "(none)"}`,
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
      `- projectId: ${this.runtimeState.projectId}`,
      `- projectMemoryTrusted: ${this.runtimeState.projectTrusted}`,
    ].join("\n");
  }

  renderModelsReport(): string {
    if (!this.runtimeState) return "pi-agent-memory models: no runtime state recorded yet.";
    return [
      "pi-agent-memory models",
      ...Object.entries(this.runtimeState.modelChains).map(([action, chain]) => `- ${action}: ${chain.length > 0 ? chain.join(" -> ") : "(session model fallback only)"}`),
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

  private renderReportOnlyAction(action: string): string {
    return [
      `pi-agent-memory ${action}`,
      `Manual ${action} is not wired to mutate stores yet.`,
      "This command is currently report-only; no files were changed.",
      `Selected recall bodies loaded from the last recall: ${this.recallEntries.length}`,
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
