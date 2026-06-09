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
  loadedRecallEntryCounts: Partial<Record<MemoryStoreKey, number>>;
  recallWarnings: string[];
  recall: MemoryRecallConfig;
  dream: MemoryDreamConfig;
  modelChains: MemoryModelChains;
  lastDreamAt?: string;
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
        loadedRecallEntryCounts: { ...counts },
        recallWarnings: [...warnings],
      };
    }
  }

  updateLoadedRecallEntries(entries: RecallEntry[], counts?: Partial<Record<MemoryStoreKey, number>>): void {
    this.recallEntries = [...entries];
    if (this.runtimeState && counts) {
      this.runtimeState = {
        ...this.runtimeState,
        loadedRecallEntryCounts: { ...counts },
      };
    }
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
        return this.renderReportOnlyAction("reindexing");
      case "memory:prune":
        return this.renderReportOnlyAction("pruning");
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
      `- loadedRecallEntries: ${sumCounts(this.runtimeState.loadedRecallEntryCounts)}`,
      `- recallWarnings: ${this.runtimeState.recallWarnings.length}`,
      "- activeStores:",
      ...formatStoreLines(this.runtimeState),
      `- lastDreamAt: ${this.runtimeState.lastDreamAt ?? "(never)"}`,
    ].join("\n");
  }

  renderInspectReport(): string {
    return [
      "pi-agent-memory inspect",
      "Current in-memory runtime snapshot (report-only; no files are changed):",
      JSON.stringify(
        {
          runtime: this.runtimeState ?? null,
          recallIndexEntriesLoaded: this.recallIndexEntries.length,
          recallEntriesLoaded: this.recallEntries.length,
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
    const loaded = this.recallEntries.length;
    return [
      "pi-agent-memory search",
      "Search is not implemented as a mutating or interactive action yet.",
      `Loaded recall entries available to automatic recall: ${loaded}`,
      "No search was executed and no files were changed.",
    ].join("\n");
  }

  private renderReportOnlyAction(action: string): string {
    return [
      `pi-agent-memory ${action}`,
      `Manual ${action} is not wired to mutate stores yet.`,
      "This command is currently report-only; no files were changed.",
      `Runtime loaded recall entries: ${this.recallEntries.length}`,
    ].join("\n");
  }
}

function sumCounts(counts: Partial<Record<MemoryStoreKey, number>>): number {
  return Object.values(counts).reduce((total, value) => total + (value ?? 0), 0);
}

function formatStoreLines(state: MemoryRuntimeState): string[] {
  const lines = (Object.entries(state.activeStorePaths) as Array<[MemoryStoreKey, string | undefined]>)
    .filter((entry): entry is [MemoryStoreKey, string] => Boolean(entry[1]))
    .map(([key, path]) => `  - ${key}: ${path} (${state.loadedRecallEntryCounts[key] ?? 0} entries)`);
  return lines.length > 0 ? lines : ["  - (none)"];
}
