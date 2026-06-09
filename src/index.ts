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
import { parseMemoryFile, parseMemoryIndex } from "./memory-files.ts";
import { buildRecallReminder, type RecallEntry } from "./recall.ts";
import { resolveStorePaths, type ResolvedStorePaths } from "./stores.ts";
import type { PiAgentMemoryConfig } from "./types.ts";

interface CurrentRuntime {
  config: PiAgentMemoryConfig;
  stores: ResolvedStorePaths;
}

interface LoadedRecallEntries {
  entries: RecallEntry[];
  counts: Partial<Record<MemoryStoreKey, number>>;
}

export default function piAgentMemoryExtension(pi: ExtensionAPI) {
  const engine = new MemoryEngine();
  const backend = createFsMemoryBackend();
  let currentRuntime: CurrentRuntime | undefined;
  registerMemoryCommands(pi, engine);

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
    const loaded = await loadRecallEntriesFromStores(stores, backend);
    engine.noteRuntimeState({
      cwd,
      hostId,
      projectFingerprint,
      projectId,
      projectTrusted,
      sharedPortable: stores.sharedPortable,
      configSources: configResult.sources,
      activeStorePaths: toActiveStorePaths(stores),
      loadedRecallEntryCounts: loaded.counts,
      recall: configResult.config.memory.recall,
      dream: configResult.config.memory.dream,
      modelChains: configResult.config.memory.modelChains,
      lastDreamAt: undefined,
    });
    engine.updateLoadedRecallEntries(loaded.entries, loaded.counts);
    currentRuntime = { config: configResult.config, stores };
  });

  pi.on("before_agent_start", async (event, _ctx) => {
    if (!currentRuntime) return undefined;
    const loaded = await loadRecallEntriesFromStores(currentRuntime.stores, backend);
    engine.updateLoadedRecallEntries(loaded.entries, loaded.counts);
    const recall = currentRuntime.config.memory.recall;
    const result = await buildRecallReminder({
      userPrompt: event.prompt,
      entries: loaded.entries,
      maxCandidates: recall.maxCandidates,
      maxInjected: recall.maxInjected,
    });
    engine.noteRecallDebug(result.debug);
    const reminder = result.reminder.trim();
    if (!reminder) return undefined;
    return {
      systemPrompt: `${event.systemPrompt}\n\n<memory-runtime>\n${reminder}\n</memory-runtime>`,
    };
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

async function loadRecallEntriesFromStores(stores: ResolvedStorePaths, backend: MemoryBackend): Promise<LoadedRecallEntries> {
  const entries: RecallEntry[] = [];
  const counts: Partial<Record<MemoryStoreKey, number>> = {};
  for (const store of activeStores(stores)) {
    const indexText = await backend.readText(join(store.path, "MEMORY.md"));
    if (!indexText) {
      counts[store.key] = 0;
      continue;
    }

    let loadedFromStore = 0;
    for (const indexEntry of parseMemoryIndex(indexText)) {
      const memoryText = await backend.readText(join(store.path, indexEntry.fileName));
      if (!memoryText) continue;
      const record = parseMemoryFile(memoryText);
      entries.push({
        storeKind: store.kind,
        title: indexEntry.title,
        fileName: indexEntry.fileName,
        hook: indexEntry.hook,
        description: record.description || indexEntry.title,
        body: record.body,
      });
      loadedFromStore += 1;
    }
    counts[store.key] = loadedFromStore;
  }
  return { entries, counts };
}

function activeStores(stores: ResolvedStorePaths): Array<{ key: MemoryStoreKey; path: string; kind: RecallEntry["storeKind"] }> {
  return [
    { key: "personalShared", path: stores.personalShared, kind: "shared" },
    { key: "personalLocal", path: stores.personalLocal, kind: "host-local" },
    stores.projectShared ? { key: "projectShared", path: stores.projectShared, kind: "shared" as const } : undefined,
    stores.projectLocal ? { key: "projectLocal", path: stores.projectLocal, kind: "host-local" as const } : undefined,
  ].filter((store): store is { key: MemoryStoreKey; path: string; kind: RecallEntry["storeKind"] } => Boolean(store));
}
