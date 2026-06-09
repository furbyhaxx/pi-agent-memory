import assert from "node:assert/strict";
import { resolveEffectiveProjectTrust, resolveProjectTrustHandlerDecision } from "../src/index.ts";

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

console.log("trust tests passed");
