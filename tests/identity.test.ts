import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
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

const concurrentRegistryRoot = mkdtempSync(join(tmpdir(), "pi-agent-memory-identity-concurrent-"));
const concurrentRegistryPath = join(concurrentRegistryRoot, "registry", "projects.json");
const identityModuleUrl = pathToFileURL(join(process.cwd(), "src", "identity.ts")).href;
await Promise.all(Array.from({ length: 8 }, (_, index) => new Promise<void>((resolveProcess, rejectProcess) => {
  const child = spawn(process.execPath, [
    "--import",
    "tsx",
    "-e",
    [
      `const { resolveStableProjectId } = await import(${JSON.stringify(identityModuleUrl)});`,
      `resolveStableProjectId({ registryPath: ${JSON.stringify(concurrentRegistryPath)}, fingerprint: "fingerprint-${index}", suggestedId: "same-project" });`,
    ].join("\n"),
  ], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });
  child.on("error", rejectProcess);
  child.on("exit", (code) => {
    if (code === 0) resolveProcess();
    else rejectProcess(new Error(`concurrent registry child exited ${code}: ${stderr}`));
  });
})));
const concurrentRegistry = JSON.parse(readFileSync(concurrentRegistryPath, "utf8"));
assert.equal(Object.keys(concurrentRegistry).length, 8);
assert.equal(new Set(Object.values(concurrentRegistry)).size, 8);
assert.deepEqual(
  Object.values(concurrentRegistry).sort(),
  ["same-project", "same-project-2", "same-project-3", "same-project-4", "same-project-5", "same-project-6", "same-project-7", "same-project-8"],
);

console.log("identity tests passed");
