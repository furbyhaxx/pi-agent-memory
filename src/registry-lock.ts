import { hostname } from "node:os";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const DEFAULT_LOCK_TIMEOUT_MS = 30_000;
const DEFAULT_STALE_LOCK_MS = 10 * 60_000;
const LOCK_POLL_MS = 25;

export function withRegistryLock<T>(registryPath: string, fn: () => T): T {
  const lockDir = `${resolve(registryPath)}.lock`;
  acquireLock(lockDir);
  try {
    return fn();
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

function acquireLock(lockDir: string): void {
  const started = Date.now();
  mkdirSync(dirname(lockDir), { recursive: true });
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(join(lockDir, "owner.json"), `${JSON.stringify({ pid: process.pid, hostname: hostname(), at: new Date().toISOString() })}\n`, "utf8");
      return;
    } catch (error) {
      if (!isAlreadyExistsError(error)) throw error;
      recoverStaleLock(lockDir);
      if (Date.now() - started >= DEFAULT_LOCK_TIMEOUT_MS) throw new Error(`Timed out waiting for pi-agent-memory project registry lock: ${lockDir}`);
      sleepSync(LOCK_POLL_MS);
    }
  }
}

function recoverStaleLock(lockDir: string): void {
  const staleAfterMs = staleLockMs();
  if (staleAfterMs <= 0) return;

  let lockStat: ReturnType<typeof statSync>;
  try {
    lockStat = statSync(lockDir);
  } catch (error) {
    if (isMissingPathError(error)) return;
    throw error;
  }

  const owner = readLockOwner(lockDir);
  const ownerAtMs = owner?.at ? Date.parse(owner.at) : Number.NaN;
  const lockAgeMs = Date.now() - (Number.isFinite(ownerAtMs) ? ownerAtMs : lockStat.mtimeMs);
  if (lockAgeMs < staleAfterMs) return;
  if (owner && (owner.hostname === undefined || owner.hostname === hostname()) && typeof owner.pid === "number" && isPidAlive(owner.pid)) return;

  rmSync(lockDir, { recursive: true, force: true });
}

function readLockOwner(lockDir: string): { pid?: number; hostname?: string; at?: string } | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(lockDir, "owner.json"), "utf8"));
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

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
