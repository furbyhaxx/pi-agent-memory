import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, dirname, join, resolve as resolvePath } from "node:path";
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
  const trustedProjects = new Map<string, boolean>();
  let currentRuntime: CurrentRuntime | undefined;
  registerMemoryCommands(pi, engine);

  // @ts-expect-error project_trust is documented by pi but missing from the published ExtensionAPI overloads.
  pi.on("project_trust", async (event, ctx) => {
    const agentDir = getAgentDir();
    const cwd = normalizeCwd(event.cwd);
    const remembered = await resolveRememberedProjectTrust(agentDir, cwd, trustedProjects);
    if (remembered !== undefined) {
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
        "This yes/no decision will be remembered by Pi and by pi-agent-memory.",
      ].join("\n"),
    );
    trustedProjects.set(cwd, ok);
    await persistProjectTrust(agentDir, cwd, ok);
    return { trusted: ok ? "yes" as const : "no" as const, remember: true };
  });

  pi.on("session_start", async (_event, ctx) => {
    const agentDir = getAgentDir();
    const cwd = normalizeCwd(ctx.cwd);
    const configResult = loadMemoryConfig(cwd, agentDir);
    const hostId = resolveHostId({ configuredHostId: configResult.config.memory.hostId, hostname: hostname() });
    const normalizedRemote = resolveGitOrigin(cwd);
    const projectFingerprint = resolveProjectFingerprint({ normalizedRemote, cwd });
    const projectId = resolveStableProjectId({
      registryPath: join(agentDir, "pi-agent-memory", "projects.json"),
      fingerprint: projectFingerprint,
      suggestedId: suggestProjectId(projectFingerprint, cwd),
    });
    const projectTrusted = Boolean(await resolveRememberedProjectTrust(agentDir, cwd, trustedProjects));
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

async function resolveRememberedProjectTrust(agentDir: string, cwd: string, currentProcess: Map<string, boolean>): Promise<boolean | undefined> {
  if (currentProcess.has(cwd)) return currentProcess.get(cwd);
  const persisted = await readProjectTrust(agentDir);
  const decision = persisted[cwd];
  if (decision !== undefined) currentProcess.set(cwd, decision);
  return decision;
}

async function persistProjectTrust(agentDir: string, cwd: string, trusted: boolean): Promise<void> {
  const trust = await readProjectTrust(agentDir);
  trust[cwd] = trusted;
  const path = projectTrustPath(agentDir);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(trust, null, 2)}\n`, "utf8");
}

async function readProjectTrust(agentDir: string): Promise<Record<string, boolean>> {
  try {
    const parsed = JSON.parse(await readFile(projectTrustPath(agentDir), "utf8")) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
  } catch (error) {
    if (isMissingPathError(error) || error instanceof SyntaxError) return {};
    throw error;
  }
}

function projectTrustPath(agentDir: string): string {
  return join(agentDir, "pi-agent-memory", "project-trust.json");
}

function isMissingPathError(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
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
