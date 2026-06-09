import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function normalizeGitRemote(input: string): string | null {
  const trimmed = input.trim();
  const sshMatch = trimmed.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (sshMatch) return `${sshMatch[1]}/${sshMatch[2].replace(/\.git$/, "")}`;
  const httpsMatch = trimmed.match(/^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/);
  if (httpsMatch) return `${httpsMatch[1]}/${httpsMatch[2].replace(/\.git$/, "")}`;
  return null;
}

export function resolveHostId(args: { configuredHostId?: string; hostname: string }): string {
  return slugify(args.configuredHostId || args.hostname || "unknown-host");
}

export function resolveStableProjectId(args: {
  registryPath: string;
  fingerprint: string;
  suggestedId: string;
}): string {
  const registry = loadRegistry(args.registryPath);
  const existing = registry[args.fingerprint];
  if (existing) return existing;
  registry[args.fingerprint] = slugify(args.suggestedId);
  mkdirSync(dirname(args.registryPath), { recursive: true });
  writeFileSync(args.registryPath, `${JSON.stringify(registry, null, 2)}\n`);
  return registry[args.fingerprint];
}

function loadRegistry(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/--+/g, "-");
}
