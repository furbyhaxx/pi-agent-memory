import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { withRegistryLock } from "./registry-lock.ts";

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

export function suggestStableProjectId(args: { fingerprint: string; cwd: string }): string {
  const name = args.fingerprint.startsWith("cwd:") ? basename(args.cwd) : basename(args.fingerprint);
  return slugify(`${name}-${shortHash(args.fingerprint)}`, "project");
}

export function resolveStableProjectId(args: {
  registryPath: string;
  fingerprint: string;
  suggestedId: string;
  warnings?: string[];
}): string {
  return withRegistryLock(args.registryPath, () => {
    const registry = loadRegistry(args.registryPath, args.warnings);
    const existing = registry[args.fingerprint];
    if (existing) return existing;
    const projectId = resolveUniqueProjectId(registry, slugify(args.suggestedId, "project"));
    registry[args.fingerprint] = projectId;
    mkdirSync(dirname(args.registryPath), { recursive: true });
    writeFileSync(args.registryPath, `${JSON.stringify(registry, null, 2)}\n`);
    return projectId;
  });
}

function loadRegistry(path: string, warnings?: string[]): Record<string, string> {
  if (!existsSync(path)) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    warnings?.push(`project registry ${path} is malformed; recovered with a new registry: ${error instanceof Error ? error.message : String(error)}`);
    return {};
  }

  if (!isRecord(parsed)) {
    warnings?.push(`project registry ${path} is malformed; recovered with a new registry: expected object`);
    return {};
  }

  const registry: Record<string, string> = {};
  let dropped = 0;
  for (const [fingerprint, projectId] of Object.entries(parsed)) {
    if (typeof projectId === "string" && projectId.trim()) registry[fingerprint] = projectId;
    else dropped++;
  }
  if (dropped > 0) warnings?.push(`project registry ${path} had ${dropped} invalid entr${dropped === 1 ? "y" : "ies"}; ignored invalid entries`);
  return registry;
}

function resolveUniqueProjectId(registry: Record<string, string>, suggestedId: string): string {
  const usedIds = new Set(Object.values(registry));
  if (!usedIds.has(suggestedId)) return suggestedId;

  let suffix = 2;
  while (usedIds.has(`${suggestedId}-${suffix}`)) suffix += 1;
  return `${suggestedId}-${suffix}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function slugify(value: string, fallback: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/--+/g, "-");
  return slug || fallback;
}

function shortHash(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 8);
}
