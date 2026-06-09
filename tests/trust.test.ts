import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveEffectiveProjectTrust, resolveProjectTrustHandlerDecision, resolveRuntimeProjectId } from "../src/index.ts";

const trustedStore = { get: () => true };
const untrustedStore = { get: () => false };
const undecidedStore = { get: () => null };

assert.equal(
  resolveEffectiveProjectTrust({
    agentDir: "/tmp/agent",
    cwd: "/tmp/project",
    argv: [],
    trustStore: untrustedStore,
    hasTrustInputs: () => false,
  }),
  true,
  "projects without trust inputs are trusted",
);

for (const approveArg of ["--approve", "-a"]) {
  assert.equal(
    resolveEffectiveProjectTrust({
      agentDir: "/tmp/agent",
      cwd: "/tmp/project",
      argv: [approveArg],
      trustStore: untrustedStore,
      hasTrustInputs: () => true,
    }),
    true,
    `${approveArg} trusts the project for this run`,
  );
}

for (const noApproveArg of ["--no-approve", "-na"]) {
  assert.equal(
    resolveEffectiveProjectTrust({
      agentDir: "/tmp/agent",
      cwd: "/tmp/project",
      argv: [noApproveArg],
      trustStore: trustedStore,
      hasTrustInputs: () => false,
    }),
    false,
    `${noApproveArg} untrusts the project for this run`,
  );
}

assert.equal(
  resolveEffectiveProjectTrust({
    agentDir: "/tmp/agent",
    cwd: "/tmp/project",
    argv: [],
    trustStore: trustedStore,
    hasTrustInputs: () => true,
  }),
  true,
  "remembered yes is trusted when no CLI override is present",
);

assert.equal(
  resolveEffectiveProjectTrust({
    agentDir: "/tmp/agent",
    cwd: "/tmp/project",
    argv: [],
    trustStore: untrustedStore,
    hasTrustInputs: () => true,
  }),
  false,
  "remembered no is untrusted when no CLI override is present",
);

assert.equal(
  resolveEffectiveProjectTrust({
    agentDir: "/tmp/agent",
    cwd: "/tmp/project",
    argv: [],
    trustStore: undecidedStore,
    hasTrustInputs: () => true,
  }),
  false,
  "projects with trust inputs and no remembered yes are untrusted until approved",
);

assert.deepEqual(
  resolveProjectTrustHandlerDecision({
    agentDir: "/tmp/agent",
    cwd: "/tmp/project",
    argv: ["--no-approve"],
    trustStore: trustedStore,
  }),
  { trusted: "no", remember: false },
  "project_trust honors --no-approve before remembered yes without persisting",
);

assert.deepEqual(
  resolveProjectTrustHandlerDecision({
    agentDir: "/tmp/agent",
    cwd: "/tmp/project",
    argv: ["--approve"],
    trustStore: untrustedStore,
  }),
  { trusted: "yes", remember: false },
  "project_trust honors --approve before remembered no without persisting",
);

assert.deepEqual(
  resolveProjectTrustHandlerDecision({
    agentDir: "/tmp/agent",
    cwd: "/tmp/project",
    argv: [],
    trustStore: trustedStore,
  }),
  { trusted: "yes", remember: true },
  "project_trust uses remembered decisions only when no CLI override is present",
);

const untrustedAgentDir = mkdtempSync(join(tmpdir(), "pi-agent-memory-untrusted-project-id-"));
assert.equal(
  resolveRuntimeProjectId({
    agentDir: untrustedAgentDir,
    projectTrusted: false,
    projectFingerprint: "github.com/example/untrusted-project",
    cwd: "/work/untrusted-project",
  }),
  undefined,
  "untrusted projects do not resolve or persist a project id at session start",
);
assert.equal(existsSync(join(untrustedAgentDir, "pi-agent-memory", "registry", "projects.json")), false);
const trustedProjectId = resolveRuntimeProjectId({
  agentDir: untrustedAgentDir,
  projectTrusted: true,
  projectFingerprint: "github.com/example/untrusted-project",
  cwd: "/work/untrusted-project",
});
assert.match(trustedProjectId ?? "", /^untrusted-project-[a-f0-9]{8}$/);
assert.equal(existsSync(join(untrustedAgentDir, "pi-agent-memory", "registry", "projects.json")), true);

console.log("trust tests passed");
