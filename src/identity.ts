import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export function normalizeGitRemote(input: string): string | null {
  const trimmed = input.trim();
  const sshMatch = trimmed.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (sshMatch) return `${sshMatch[1]}/${sshMatch[2].replace(/\.git$/, "")}`;
  const httpsMatch = trimmed.match(/^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/);
  if (httpsMatch) return `${httpsMatch[1]}/${httpsMatch[2].replace(/\.git$/, "")}`;
  return null;
}

export function resolveHostId(args: { configuredHostId?: string; hostname: string }): string {
  return slugify(args.configuredHostId || args.hostname || "unknown-host", "unknown-host");
}

export function resolveProjectFingerprint(args: { normalizedRemote?: string | null; cwd: string }): string {
  const normalizedRemote = args.normalizedRemote?.trim();
  if (normalizedRemote) return normalizedRemote;
  return `cwd:${resolve(args.cwd)}`;
}

export function resolveConfiguredProjectId(configuredProjectId: string): string {
  return slugify(configuredProjectId, "project");
}

export function resolveStableProjectId(args: {
  registryPath: string;
  fingerprint: string;
  suggestedId: string;
}): string {
  const registry = loadRegistry(args.registryPath);
  const existing = registry[args.fingerprint];
  if (existing) return existing;
  const projectId = resolveUniqueProjectId(registry, slugify(args.suggestedId, "project"));
  registry[args.fingerprint] = projectId;
  mkdirSync(dirname(args.registryPath), { recursive: true });
  writeFileSync(args.registryPath, `${JSON.stringify(registry, null, 2)}\n`);
  return projectId;
}

function loadRegistry(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
}

function resolveUniqueProjectId(registry: Record<string, string>, suggestedId: string): string {
  const usedIds = new Set(Object.values(registry));
  if (!usedIds.has(suggestedId)) return suggestedId;

  let suffix = 2;
  while (usedIds.has(`${suggestedId}-${suffix}`)) suffix += 1;
  return `${suggestedId}-${suffix}`;
}

function slugify(value: string, fallback: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/--+/g, "-");
  return slug || fallback;
}
