import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const LOCK_DIR_NAME = ".pi-agent-memory.lock";
const DEFAULT_LOCK_TIMEOUT_MS = 30_000;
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
      await writeFile(join(lockDir, "owner.json"), `${JSON.stringify({ pid: process.pid, at: new Date().toISOString() })}\n`, "utf8");
      return;
    } catch (error) {
      if (!isAlreadyExistsError(error)) throw error;
      if (Date.now() - started >= DEFAULT_LOCK_TIMEOUT_MS) throw new Error(`Timed out waiting for pi-agent-memory store mutation lock: ${storeDir}`);
      await sleep(LOCK_POLL_MS);
    }
  }
}

async function releaseFsLock(storeDir: string): Promise<void> {
  await rm(join(storeDir, LOCK_DIR_NAME), { recursive: true, force: true });
}

function isAlreadyExistsError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}
