export type MemoryActionName =
  | "recallSelection"
  | "recallSynthesis"
  | "saveExtraction"
  | "mergeDecision"
  | "dream"
  | "stalenessVerification";

export interface MemoryRecallConfig {
  maxCandidates: number;
  maxInjected: number;
  maxReminderChars: number;
}

export interface MemoryDreamConfig {
  minHoursBetweenRuns: number;
  minMutations: number;
  minSessions: number;
}

export interface MemoryModelChains {
  recallSelection: string[];
  recallSynthesis: string[];
  saveExtraction: string[];
  mergeDecision: string[];
  dream: string[];
  stalenessVerification: string[];
}

export interface MemorySettings {
  sharedRoot?: string;
  hostId?: string;
  projectId?: string;
  recall: MemoryRecallConfig;
  dream: MemoryDreamConfig;
  modelChains: MemoryModelChains;
}

export interface PiAgentMemoryConfig {
  memory: MemorySettings;
}

export interface LoadedMemoryConfig {
  config: PiAgentMemoryConfig;
  sources: string[];
  warnings: string[];
}
