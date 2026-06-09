import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  normalizeGitRemote,
  resolveHostId,
  resolveStableProjectId,
} from "../src/identity.ts";

assert.equal(normalizeGitRemote("git@github.com:furbyhaxx/pi-agent-memory.git"), "github.com/furbyhaxx/pi-agent-memory");
assert.equal(normalizeGitRemote("https://github.com/furbyhaxx/pi-agent-memory.git"), "github.com/furbyhaxx/pi-agent-memory");
assert.equal(resolveHostId({ configuredHostId: "main-dev-box", hostname: "ignored-host" }), "main-dev-box");
assert.equal(resolveHostId({ configuredHostId: undefined, hostname: "Dev Host 01" }), "dev-host-01");

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-identity-"));
mkdirSync(join(root, "registry"), { recursive: true });

const first = resolveStableProjectId({
  registryPath: join(root, "registry", "projects.json"),
  fingerprint: "github.com/furbyhaxx/pi-agent-memory",
  suggestedId: "pi-agent-memory-main",
});
const second = resolveStableProjectId({
  registryPath: join(root, "registry", "projects.json"),
  fingerprint: "github.com/furbyhaxx/pi-agent-memory",
  suggestedId: "different-id-ignored",
});

assert.equal(first, "pi-agent-memory-main");
assert.equal(second, "pi-agent-memory-main");
const registry = JSON.parse(readFileSync(join(root, "registry", "projects.json"), "utf8"));
assert.equal(registry["github.com/furbyhaxx/pi-agent-memory"], "pi-agent-memory-main");

console.log("identity tests passed");
