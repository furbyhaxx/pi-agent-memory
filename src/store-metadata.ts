import { join } from "node:path";
import type { MemoryBackend } from "./backend.ts";
import type { MemoryStoreKey } from "./engine.ts";
import type { MemoryStorePortability, MemoryStoreScope } from "./stores.ts";
import { withStoreMutationLock } from "./store-lock.ts";

export const STORE_METADATA_FILE = ".pi-store.json";
export const STORE_METADATA_SCHEMA_VERSION = 1;

export interface StoreMetadata {
  schemaVersion: 1;
  scope: MemoryStoreScope;
  portability: MemoryStorePortability;
  hostId?: string;
  projectId?: string;
  lastMaintenanceAt: string | null;
  lastDreamAt: string | null;
  sessionCountSinceLastDream: number;
  mutationCountSinceLastDream: number;
}

export interface StoreMetadataContext {
  storeKey: MemoryStoreKey;
  hostId: string;
  projectId?: string;
  sharedPortable: boolean;
}

export interface StoreMetadataReadResult {
  metadata: StoreMetadata | null;
  warnings: string[];
}

export interface StoreMetadataUpdateResult {
  metadata: StoreMetadata;
  warnings: string[];
}

export async function readStoreMetadata(args: { backend: MemoryBackend; storeDir: string }): Promise<StoreMetadataReadResult> {
  const raw = await args.backend.readText(join(args.storeDir, STORE_METADATA_FILE));
  if (raw === null) return { metadata: null, warnings: [] };
  try {
    return { metadata: normalizeStoreMetadata(JSON.parse(raw), undefined), warnings: [] };
  } catch (error) {
    return {
      metadata: null,
      warnings: [`${STORE_METADATA_FILE}: failed to parse store metadata; falling back to defaults: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}

export async function ensureStoreMetadata(args: {
  backend: MemoryBackend;
  storeDir: string;
  context: StoreMetadataContext;
}): Promise<StoreMetadataUpdateResult> {
  return updateStoreMetadata(args, (metadata) => metadata);
}

export async function incrementStoreSessionCount(args: {
  backend: MemoryBackend;
  storeDir: string;
  context: StoreMetadataContext;
}): Promise<StoreMetadataUpdateResult> {
  return updateStoreMetadata(args, (metadata) => ({
    ...metadata,
    sessionCountSinceLastDream: metadata.sessionCountSinceLastDream + 1,
  }));
}

export async function incrementStoreMutationCount(args: {
  backend: MemoryBackend;
  storeDir: string;
  context: StoreMetadataContext;
  amount: number;
}): Promise<StoreMetadataUpdateResult> {
  const amount = Math.max(0, Math.trunc(args.amount));
  return updateStoreMetadata(args, (metadata) => ({
    ...metadata,
    mutationCountSinceLastDream: metadata.mutationCountSinceLastDream + amount,
  }));
}

export async function touchStoreMaintenance(args: {
  backend: MemoryBackend;
  storeDir: string;
  context: StoreMetadataContext;
  at: string;
}): Promise<StoreMetadataUpdateResult> {
  return updateStoreMetadata(args, (metadata) => ({
    ...metadata,
    lastMaintenanceAt: args.at,
  }));
}

export async function touchStoreDream(args: {
  backend: MemoryBackend;
  storeDir: string;
  context: StoreMetadataContext;
  at: string;
}): Promise<StoreMetadataUpdateResult> {
  return updateStoreMetadata(args, (metadata) => ({
    ...metadata,
    lastDreamAt: args.at,
    sessionCountSinceLastDream: 0,
    mutationCountSinceLastDream: 0,
  }));
}

export async function updateStoreMetadata(
  args: {
    backend: MemoryBackend;
    storeDir: string;
    context: StoreMetadataContext;
  },
  mutate: (metadata: StoreMetadata) => StoreMetadata,
): Promise<StoreMetadataUpdateResult> {
  return withStoreMutationLock(args.storeDir, async () => {
    const existing = await readStoreMetadata({ backend: args.backend, storeDir: args.storeDir });
    const base = normalizeStoreMetadata(existing.metadata, args.context);
    const updated = normalizeStoreMetadata(mutate(base), args.context);
    await writeStoreMetadata({ backend: args.backend, storeDir: args.storeDir, metadata: updated });
    return { metadata: updated, warnings: existing.warnings };
  });
}

export async function writeStoreMetadata(args: {
  backend: MemoryBackend;
  storeDir: string;
  metadata: StoreMetadata;
}): Promise<void> {
  await args.backend.writeText(join(args.storeDir, STORE_METADATA_FILE), `${JSON.stringify(args.metadata, null, 2)}\n`);
}

export function buildDefaultStoreMetadata(context: StoreMetadataContext): StoreMetadata {
  const scope = scopeForStoreKey(context.storeKey);
  const portability = portabilityForStoreKey(context.storeKey, context.sharedPortable);
  return {
    schemaVersion: STORE_METADATA_SCHEMA_VERSION,
    scope,
    portability,
    ...(portability === "host-local" ? { hostId: context.hostId } : {}),
    ...(scope === "project" && context.projectId ? { projectId: context.projectId } : {}),
    lastMaintenanceAt: null,
    lastDreamAt: null,
    sessionCountSinceLastDream: 0,
    mutationCountSinceLastDream: 0,
  };
}

function normalizeStoreMetadata(value: unknown, context: StoreMetadataContext | undefined): StoreMetadata {
  const fallback = context ? buildDefaultStoreMetadata(context) : buildFallbackMetadata();
  const input = isRecord(value) ? value : {};
  const scope = context ? fallback.scope : input.scope === "project" ? "project" : "personal";
  const portability = context ? fallback.portability : normalizePortability(input.portability);
  return {
    schemaVersion: STORE_METADATA_SCHEMA_VERSION,
    scope,
    portability,
    ...(portability === "host-local" ? { hostId: stringOrUndefined(context?.hostId ?? input.hostId) } : {}),
    ...(scope === "project" ? { projectId: stringOrUndefined(context?.projectId ?? input.projectId) } : {}),
    lastMaintenanceAt: nullableString(input.lastMaintenanceAt),
    lastDreamAt: nullableString(input.lastDreamAt),
    sessionCountSinceLastDream: nonNegativeInt(input.sessionCountSinceLastDream),
    mutationCountSinceLastDream: nonNegativeInt(input.mutationCountSinceLastDream),
  };
}

function buildFallbackMetadata(): StoreMetadata {
  return {
    schemaVersion: STORE_METADATA_SCHEMA_VERSION,
    scope: "personal",
    portability: "agent-local",
    lastMaintenanceAt: null,
    lastDreamAt: null,
    sessionCountSinceLastDream: 0,
    mutationCountSinceLastDream: 0,
  };
}

function scopeForStoreKey(storeKey: MemoryStoreKey): MemoryStoreScope {
  return storeKey.startsWith("project") ? "project" : "personal";
}

function portabilityForStoreKey(storeKey: MemoryStoreKey, sharedPortable: boolean): MemoryStorePortability {
  if (storeKey.endsWith("Local")) return "host-local";
  return sharedPortable ? "portable" : "agent-local";
}

function normalizePortability(value: unknown): MemoryStorePortability {
  return value === "portable" || value === "host-local" || value === "agent-local" ? value : "agent-local";
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function nonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
