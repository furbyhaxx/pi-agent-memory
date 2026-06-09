import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { LoadedMemoryConfig, PiAgentMemoryConfig } from "./types.ts";

export const DEFAULT_MEMORY_CONFIG: PiAgentMemoryConfig = {
  memory: {
    sharedRoot: undefined,
    hostId: undefined,
    projectId: undefined,
    recall: {
      maxCandidates: 8,
      maxInjected: 5,
      maxReminderChars: 6000,
    },
    dream: {
      minHoursBetweenRuns: 24,
      minMutations: 12,
      minSessions: 3,
    },
    modelChains: {
      recallSelection: [],
      recallSynthesis: [],
      saveExtraction: [],
      mergeDecision: [],
      dream: [],
      stalenessVerification: [],
    },
  },
};

export function loadMemoryConfig(
  cwd: string,
  agentDir = getAgentDir(),
  options: { projectTrusted?: boolean } = {},
): LoadedMemoryConfig {
  const globalPath = join(agentDir, "pi-agent-memory.json");
  const projectPath = join(cwd, ".pi", "pi-agent-memory.json");
  const globalConfig = readConfigFile(globalPath);
  const projectTrusted = options.projectTrusted ?? true;
  const projectConfig = projectTrusted ? readConfigFile(projectPath) : { value: {}, warnings: [] };
  const merged = deepMerge(deepMerge(DEFAULT_MEMORY_CONFIG, globalConfig.value), projectConfig.value);
  return {
    config: sanitizeConfig(merged),
    sources: [globalPath, projectTrusted ? projectPath : undefined]
      .filter((path): path is string => typeof path === "string")
      .filter((path) => existsSync(path)),
    warnings: [...globalConfig.warnings, ...projectConfig.warnings],
  };
}

function readConfigFile(path: string): { value: unknown; warnings: string[] } {
  if (!existsSync(path)) return { value: {}, warnings: [] };
  try {
    return { value: normalizeAliases(JSON.parse(readFileSync(path, "utf8"))), warnings: [] };
  } catch (error) {
    return {
      value: {},
      warnings: [`${path}: failed to parse pi-agent-memory config; using defaults for this file: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}

function sanitizeConfig(value: any): PiAgentMemoryConfig {
  return {
    memory: {
      sharedRoot: nonEmptyString(value?.memory?.sharedRoot),
      hostId: nonEmptyString(value?.memory?.hostId),
      projectId: nonEmptyString(value?.memory?.projectId),
      recall: {
        maxCandidates: positiveInt(value?.memory?.recall?.maxCandidates, 8),
        maxInjected: positiveInt(value?.memory?.recall?.maxInjected, 5),
        maxReminderChars: positiveInt(value?.memory?.recall?.maxReminderChars, 6000),
      },
      dream: {
        minHoursBetweenRuns: positiveInt(value?.memory?.dream?.minHoursBetweenRuns, 24),
        minMutations: positiveInt(value?.memory?.dream?.minMutations, 12),
        minSessions: positiveInt(value?.memory?.dream?.minSessions, 3),
      },
      modelChains: {
        recallSelection: stringList(value?.memory?.modelChains?.recallSelection),
        recallSynthesis: stringList(value?.memory?.modelChains?.recallSynthesis),
        saveExtraction: stringList(value?.memory?.modelChains?.saveExtraction),
        mergeDecision: stringList(value?.memory?.modelChains?.mergeDecision),
        dream: stringList(value?.memory?.modelChains?.dream),
        stalenessVerification: stringList(value?.memory?.modelChains?.stalenessVerification),
      },
    },
  };
}

function normalizeAliases(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeAliases);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [snakeToCamel(key), normalizeAliases(child)]),
  );
}

function snakeToCamel(value: string): string {
  return value.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

function deepMerge<T>(base: T, override: any): T {
  if (!isRecord(base) || !isRecord(override)) return clone(override ?? base);
  const output: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(override)) {
    const current = output[key];
    output[key] = isRecord(current) && isRecord(value) ? deepMerge(current, value) : clone(value);
  }
  return output as T;
}

function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => clone(item)) as T;
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, clone(child)])) as T;
  }
  return value;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
