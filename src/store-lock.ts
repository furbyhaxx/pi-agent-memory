import { AsyncLocalStorage } from "node:async_hooks";
import { hostname } from "node:os";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const LOCK_DIR_NAME = ".pi-agent-memory.lock";
const DEFAULT_LOCK_TIMEOUT_MS = 30_000;
const DEFAULT_STALE_LOCK_MS = 10 * 60_000;
const LOCK_POLL_MS = 25;

const heldLocks = new AsyncLocalStorage<Set<string>>();
const inProcessLocks = new Map<string, Promise<void>>();

export async function withStoreMutationLock<T>(storeDir: string, fn: () => Promise<T>): Promise<T> {
  const lockKey = resolve(storeDir);
  const held = heldLocks.getStore();
  if (held?.has(lockKey)) return fn();

  await acquireInProcessLock(lockKey);
  let fsLockAcquired = false;
  try {
    await acquireFsLock(lockKey);
    fsLockAcquired = true;
    const nextHeld = new Set(held ?? []);
    nextHeld.add(lockKey);
    return await heldLocks.run(nextHeld, fn);
  } finally {
    try {
      if (fsLockAcquired) await releaseFsLock(lockKey);
    } finally {
      releaseInProcessLock(lockKey);
    }
  }
}

async function acquireInProcessLock(lockKey: string): Promise<void> {
  while (inProcessLocks.has(lockKey)) await inProcessLocks.get(lockKey);
  let release!: () => void;
  inProcessLocks.set(lockKey, new Promise<void>((resolveLock) => {
    release = resolveLock;
  }));
  (inProcessLocks.get(lockKey) as Promise<void> & { release?: () => void }).release = release;
}

function releaseInProcessLock(lockKey: string): void {
  const lock = inProcessLocks.get(lockKey) as (Promise<void> & { release?: () => void }) | undefined;
  inProcessLocks.delete(lockKey);
  lock?.release?.();
}

async function acquireFsLock(storeDir: string): Promise<void> {
  const lockDir = join(storeDir, LOCK_DIR_NAME);
  const started = Date.now();
  await mkdir(storeDir, { recursive: true });
  for (;;) {
    try {
      await mkdir(lockDir);
      await writeFile(join(lockDir, "owner.json"), `${JSON.stringify({ pid: process.pid, hostname: hostname(), at: new Date().toISOString() })}\n`, "utf8");
      return;
    } catch (error) {
      if (!isAlreadyExistsError(error)) throw error;
      await recoverStaleFsLock(lockDir);
      if (Date.now() - started >= DEFAULT_LOCK_TIMEOUT_MS) throw new Error(`Timed out waiting for pi-agent-memory store mutation lock: ${storeDir}`);
      await sleep(LOCK_POLL_MS);
    }
  }
}

async function releaseFsLock(storeDir: string): Promise<void> {
  await rm(join(storeDir, LOCK_DIR_NAME), { recursive: true, force: true });
}

async function recoverStaleFsLock(lockDir: string): Promise<void> {
  const staleAfterMs = staleLockMs();
  if (staleAfterMs <= 0) return;

  let lockStat: Awaited<ReturnType<typeof stat>>;
  try {
    lockStat = await stat(lockDir);
  } catch (error) {
    if (isMissingPathError(error)) return;
    throw error;
  }

  const owner = await readLockOwner(lockDir);
  const ownerAtMs = owner?.at ? Date.parse(owner.at) : Number.NaN;
  const lockAgeMs = Date.now() - (Number.isFinite(ownerAtMs) ? ownerAtMs : lockStat.mtimeMs);
  if (lockAgeMs < staleAfterMs) return;
  if (owner && (owner.hostname === undefined || owner.hostname === hostname()) && typeof owner.pid === "number" && isPidAlive(owner.pid)) return;

  await rm(lockDir, { recursive: true, force: true });
}

async function readLockOwner(lockDir: string): Promise<{ pid?: number; hostname?: string; at?: string } | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(lockDir, "owner.json"), "utf8"));
    if (!isRecord(parsed)) return null;
    return {
      pid: typeof parsed.pid === "number" ? parsed.pid : undefined,
      hostname: typeof parsed.hostname === "string" ? parsed.hostname : undefined,
      at: typeof parsed.at === "string" ? parsed.at : undefined,
    };
  } catch {
    return null;
  }
}

function staleLockMs(): number {
  const configured = Number(process.env.PI_AGENT_MEMORY_LOCK_STALE_MS ?? "");
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_STALE_LOCK_MS;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

function isAlreadyExistsError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}

function isMissingPathError(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}
