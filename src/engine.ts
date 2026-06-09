import type { RecallDebugSnapshot } from "./recall.ts";

export interface MemoryRuntimeState {
  hostId: string;
  projectId?: string;
  sharedPortable: boolean;
  configSources: string[];
  lastDreamAt?: string;
}

export class MemoryEngine {
  private lastRecallDebug: RecallDebugSnapshot | undefined;
  private runtimeState: MemoryRuntimeState | undefined;
  private readonly now: () => number;

  constructor(args: { now?: () => number } = {}) {
    this.now = args.now ?? (() => Date.now());
  }

  noteRuntimeState(state: MemoryRuntimeState): void {
    this.runtimeState = state;
  }

  noteRecallDebug(snapshot: RecallDebugSnapshot): void {
    this.lastRecallDebug = snapshot;
  }

  getRecallDebug(): RecallDebugSnapshot | undefined {
    return this.lastRecallDebug;
  }

  shouldUseProjectMemory(args: { trustedProject: boolean; projectId?: string }): boolean {
    return args.trustedProject && Boolean(args.projectId);
  }

  renderStatusReport(): string {
    if (!this.runtimeState) return "pi-agent-memory status: no runtime state recorded yet.";
    return [
      "pi-agent-memory status",
      `- hostId: ${this.runtimeState.hostId}`,
      `- projectId: ${this.runtimeState.projectId ?? "(none)"}`,
      `- sharedPortable: ${this.runtimeState.sharedPortable}`,
      `- configSources: ${this.runtimeState.configSources.join(", ") || "(none)"}`,
      `- lastDreamAt: ${this.runtimeState.lastDreamAt ?? "(never)"}`,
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
      this.lastRecallDebug.reminder,
    ].join("\n");
  }

  getNow(): number {
    return this.now();
  }
}
