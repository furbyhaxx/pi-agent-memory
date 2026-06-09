import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  normalizeGitRemote,
  resolveConfiguredProjectId,
  resolveHostId,
  resolveProjectFingerprint,
  resolveStableProjectId,
  suggestStableProjectId,
} from "../src/identity.ts";

assert.equal(normalizeGitRemote("git@github.com:furbyhaxx/pi-agent-memory.git"), "github.com/furbyhaxx/pi-agent-memory");
assert.equal(normalizeGitRemote("https://github.com/furbyhaxx/pi-agent-memory.git"), "github.com/furbyhaxx/pi-agent-memory");
assert.equal(resolveHostId({ configuredHostId: "main-dev-box", hostname: "ignored-host" }), "main-dev-box");
assert.equal(resolveHostId({ configuredHostId: undefined, hostname: "Dev Host 01" }), "dev-host-01");
assert.equal(resolveHostId({ configuredHostId: "!!!", hostname: "" }), "unknown-host");
assert.equal(resolveConfiguredProjectId("../Manual Project!!"), "manual-project");
assert.equal(
  resolveProjectFingerprint({
    normalizedRemote: "github.com/furbyhaxx/pi-agent-memory",
    cwd: "/ignored",
  }),
  "github.com/furbyhaxx/pi-agent-memory",
);
assert.equal(
  resolveProjectFingerprint({ normalizedRemote: null, cwd: join("tmp", "project", "..", "project") }),
  `cwd:${resolve("tmp", "project")}`,
);

const projectSuggestionA = suggestStableProjectId({ fingerprint: "github.com/example/service", cwd: "/ignored/service" });
const projectSuggestionB = suggestStableProjectId({ fingerprint: "github.com/other/service", cwd: "/ignored/service" });
assert.match(projectSuggestionA, /^service-[a-f0-9]{8}$/);
assert.match(projectSuggestionB, /^service-[a-f0-9]{8}$/);
assert.notEqual(projectSuggestionA, projectSuggestionB);
assert.equal(suggestStableProjectId({ fingerprint: "github.com/example/service", cwd: "/different-host/service" }), projectSuggestionA);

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

const collisionRoot = mkdtempSync(join(tmpdir(), "pi-agent-memory-identity-collision-"));
const collisionRegistryPath = join(collisionRoot, "registry", "projects.json");
const collisionFirst = resolveStableProjectId({
  registryPath: collisionRegistryPath,
  fingerprint: "github.com/example/project-a",
  suggestedId: "same-project",
});
const collisionSecond = resolveStableProjectId({
  registryPath: collisionRegistryPath,
  fingerprint: "github.com/example/project-b",
  suggestedId: "same-project",
});
const collisionThird = resolveStableProjectId({
  registryPath: collisionRegistryPath,
  fingerprint: "github.com/example/project-c",
  suggestedId: "same-project",
});
const collisionSecondAgain = resolveStableProjectId({
  registryPath: collisionRegistryPath,
  fingerprint: "github.com/example/project-b",
  suggestedId: "ignored",
});

assert.equal(collisionFirst, "same-project");
assert.equal(collisionSecond, "same-project-2");
assert.equal(collisionThird, "same-project-3");
assert.equal(collisionSecondAgain, "same-project-2");

const corruptRegistryRoot = mkdtempSync(join(tmpdir(), "pi-agent-memory-identity-corrupt-"));
const corruptRegistryPath = join(corruptRegistryRoot, "registry", "projects.json");
mkdirSync(join(corruptRegistryRoot, "registry"), { recursive: true });
writeFileSync(corruptRegistryPath, "{not valid json");
const corruptRegistryWarnings: string[] = [];
const recoveredProjectId = resolveStableProjectId({
  registryPath: corruptRegistryPath,
  fingerprint: "github.com/example/recovered-project",
  suggestedId: "recovered-project",
  warnings: corruptRegistryWarnings,
});
assert.equal(recoveredProjectId, "recovered-project");
assert.equal(corruptRegistryWarnings.some((warning) => warning.includes("malformed") && warning.includes("recovered with a new registry")), true);
assert.deepEqual(JSON.parse(readFileSync(corruptRegistryPath, "utf8")), {
  "github.com/example/recovered-project": "recovered-project",
});

assert.equal(
  resolveStableProjectId({
    registryPath: join(mkdtempSync(join(tmpdir(), "pi-agent-memory-empty-slug-")), "registry", "projects.json"),
    fingerprint: "empty-slug",
    suggestedId: "!!!",
  }),
  "project",
);

console.log("identity tests passed");
