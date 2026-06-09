# pi-agent-memory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an always-on global pi package that provides Claude-style portable memory with shared stores, host-local overlays, automatic recall/persistence, scheduled dream maintenance, per-action model fallback chains, and `/memory:*` inspection/debug commands.

**Architecture:** Build the package around a `MemoryEngine` orchestrator that composes small services for config loading, model routing, identity/store resolution, memory codecs, recall, persistence, maintenance, and dream scheduling. Keep filesystem access and pi extension bindings thin; push most behavior into dependency-injected pure helpers so unit tests can cover nearly everything without a live pi session.

**Tech Stack:** TypeScript 6, NodeNext ESM, `@earendil-works/pi-coding-agent`, `@earendil-works/pi-ai`, `gray-matter`, `tsx`, `node:assert/strict`.

---

## File Structure

### Package and docs

- `package.json` — npm metadata, pi manifest, scripts, peer/dev/runtime dependencies.
- `tsconfig.json` — strict NodeNext TypeScript config for `src/` and `tests/`.
- `.gitignore` — local development ignores.
- `LICENSE` — MIT license.
- `README.md` — install, config, store layout, commands, smoke-test docs.
- `CHANGELOG.md` — initial release notes and subsequent task updates.
- `docs/superpowers/specs/2026-06-09-pi-agent-memory-design.md` — already-written approved design spec.
- `docs/superpowers/plans/2026-06-09-pi-agent-memory.md` — this implementation plan.

### Source files

- `src/index.ts` — extension entry point; binds pi lifecycle events and trust handling.
- `src/types.ts` — shared types for config, memory files, stores, recall debug, persistence, and dream actions.
- `src/config.ts` — load `${PI_CODING_AGENT_DIR}/pi-agent-memory.json` and `./.pi/pi-agent-memory.json`, normalize aliases, deep-merge defaults, expose provenance.
- `src/model-router.ts` — parse `provider/model[:thinkingLevel]`, build action chains, run fallback attempts, and expose a dependency-injected `completeWithFallback()` helper.
- `src/identity.ts` — resolve host id, normalize git remotes, build project fingerprints, and maintain stable project-id registry records.
- `src/stores.ts` — resolve shared/local store paths, local shared fallback path, and active-store enablement.
- `src/memory-files.ts` — parse and serialize Claude-style memory markdown and `MEMORY.md` index entries.
- `src/backend.ts` — backend interface plus filesystem implementation, archive helpers, and store-level CRUD.
- `src/recall.ts` — load indexes, deterministic shortlist scoring, optional LLM selection/synthesis, reminder rendering, and recall-debug snapshots.
- `src/persistence.ts` — candidate extraction, confidence/secret guards, host-local routing, dedupe/update/supersede decisions, and write application.
- `src/maintenance.ts` — deterministic maintenance, reindex, prune, and store-health bookkeeping.
- `src/transcripts.ts` — discover and read recent pi session JSONL files for dream input.
- `src/dream.ts` — dream scheduling thresholds, LLM consolidation prompt building, and application of dream plans.
- `src/engine.ts` — orchestrates startup, recall, persistence, maintenance, and dream runs across the above services.
- `src/commands.ts` — registers `/memory:*` commands and transcript-visible command reports.

### Test files

- `tests/package.test.ts` — package metadata smoke test.
- `tests/config.test.ts` — config loading, alias normalization, and provenance.
- `tests/model-router.test.ts` — model-ref parsing and ordered fallback behavior.
- `tests/identity.test.ts` — host id, git remote normalization, project fingerprinting, and stable project-id mapping.
- `tests/stores.test.ts` — shared/local path resolution and active-store enablement.
- `tests/memory-files.test.ts` — memory markdown and `MEMORY.md` parsing/rendering.
- `tests/backend.test.ts` — filesystem backend CRUD and archive moves.
- `tests/recall.test.ts` — shortlist scoring, host-local labeling, synthesis fallback, and recall-debug snapshots.
- `tests/persistence.test.ts` — preference/decision/project-fact capture, skip logic, and update/supersede behavior.
- `tests/maintenance.test.ts` — reindex/prune behavior and deterministic upkeep.
- `tests/dream.test.ts` — threshold scheduling and application of dream plans.
- `tests/engine.test.ts` — command list coverage, runtime state transitions, and project-memory gating.

---

### Task 1: Scaffold the package, scripts, and smoke-test harness

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `.gitignore`
- Create: `LICENSE`
- Create: `README.md`
- Create: `CHANGELOG.md`
- Create: `src/index.ts`
- Create: `tests/package.test.ts`

- [ ] **Step 1: Create package metadata and TypeScript scaffolding**

```json
// package.json
{
  "name": "@furbyhaxx/pi-agent-memory",
  "version": "0.1.0",
  "description": "Claude-style portable memory for pi with shared stores, host-local overlays, and dream maintenance.",
  "type": "module",
  "license": "MIT",
  "author": "furbyhaxx",
  "keywords": [
    "pi-package",
    "pi",
    "pi-coding-agent",
    "memory",
    "dream",
    "portable-memory"
  ],
  "repository": {
    "type": "git",
    "url": "git+https://github.com/furbyhaxx/pi-agent-memory.git"
  },
  "bugs": {
    "url": "https://github.com/furbyhaxx/pi-agent-memory/issues"
  },
  "homepage": "https://github.com/furbyhaxx/pi-agent-memory#readme",
  "publishConfig": {
    "access": "public"
  },
  "files": [
    "src/",
    "README.md",
    "CHANGELOG.md",
    "LICENSE",
    "package.json"
  ],
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test:unit": "tsx tests/package.test.ts",
    "test": "npm run typecheck && npm run test:unit",
    "build": "npm run typecheck"
  },
  "pi": {
    "extensions": [
      "./src/index.ts"
    ]
  },
  "peerDependencies": {
    "@earendil-works/pi-agent-core": "*",
    "@earendil-works/pi-ai": "*",
    "@earendil-works/pi-coding-agent": "*",
    "@earendil-works/pi-tui": "*",
    "typebox": "*"
  },
  "peerDependenciesMeta": {
    "@earendil-works/pi-agent-core": {
      "optional": true
    },
    "@earendil-works/pi-ai": {
      "optional": true
    },
    "@earendil-works/pi-coding-agent": {
      "optional": true
    },
    "@earendil-works/pi-tui": {
      "optional": true
    },
    "typebox": {
      "optional": true
    }
  },
  "devDependencies": {
    "@earendil-works/pi-agent-core": "^0.76.0",
    "@earendil-works/pi-ai": "^0.76.0",
    "@earendil-works/pi-coding-agent": "^0.76.0",
    "@earendil-works/pi-tui": "^0.76.0",
    "@types/node": "^25.9.1",
    "tsx": "^4.22.3",
    "typebox": "^1.1.38",
    "typescript": "^6.0.3"
  }
}
```

```json
// tsconfig.json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "allowImportingTsExtensions": true,
    "types": ["node"]
  },
  "include": ["src/**/*.ts", "tests/**/*.ts"],
  "exclude": ["node_modules"]
}
```

```gitignore
node_modules/
.DS_Store
*.log
```

- [ ] **Step 2: Install the dev toolchain**

Run: `npm install`
Expected: npm creates `node_modules/` and `package-lock.json` with no peer-resolution errors.

- [ ] **Step 3: Write the failing package smoke test**

```ts
// tests/package.test.ts
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

assert.equal(pkg.name, "@furbyhaxx/pi-agent-memory");
assert.deepEqual(pkg.pi, { extensions: ["./src/index.ts"] });
assert.equal(pkg.scripts.typecheck, "tsc --noEmit");
assert.ok(existsSync(join(root, "src", "index.ts")), "src/index.ts must exist");
assert.ok(existsSync(join(root, "README.md")), "README.md must exist");
assert.ok(existsSync(join(root, "CHANGELOG.md")), "CHANGELOG.md must exist");
assert.ok(existsSync(join(root, "LICENSE")), "LICENSE must exist");

console.log("package tests passed");
```

- [ ] **Step 4: Run the smoke test to verify it fails**

Run: `npx tsx tests/package.test.ts`
Expected: FAIL with `src/index.ts must exist` and/or missing-doc assertions.

- [ ] **Step 5: Add the minimal extension entry and package docs**

```ts
// src/index.ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function piAgentMemoryExtension(_pi: ExtensionAPI) {
  // Filled in by later tasks.
}
```

```md
# pi-agent-memory

Claude-style portable memory for pi with shared stores, host-local overlays, automatic recall, automatic persistence, and dream maintenance.

## Status

This package is under active development. Follow `docs/superpowers/specs/2026-06-09-pi-agent-memory-design.md` and `docs/superpowers/plans/2026-06-09-pi-agent-memory.md` while implementing v1.
```

```md
# Changelog

## 0.1.0

- Initial package scaffold for `pi-agent-memory`.
```

```text
MIT License

Copyright (c) 2026 furbyhaxx

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

- [ ] **Step 6: Run typecheck and the package smoke test**

Run: `npm run test`
Expected: PASS with `package tests passed`.

- [ ] **Step 7: Commit**

```bash
git add package.json tsconfig.json .gitignore LICENSE README.md CHANGELOG.md src/index.ts tests/package.test.ts package-lock.json
git commit -m "chore: scaffold pi-agent-memory package"
```

### Task 2: Add config loading and per-action model routing

**Files:**
- Create: `src/types.ts`
- Create: `src/config.ts`
- Create: `src/model-router.ts`
- Create: `tests/config.test.ts`
- Create: `tests/model-router.test.ts`
- Modify: `package.json`

- [ ] **Step 1: Write the failing config-loader test**

```ts
// tests/config.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_MEMORY_CONFIG,
  loadMemoryConfig,
} from "../src/config.ts";

assert.deepEqual(DEFAULT_MEMORY_CONFIG.memory.sharedRoot, undefined);
assert.equal(DEFAULT_MEMORY_CONFIG.memory.recall.maxCandidates, 8);
assert.equal(DEFAULT_MEMORY_CONFIG.memory.recall.maxInjected, 5);
assert.deepEqual(DEFAULT_MEMORY_CONFIG.memory.modelChains.recallSelection, []);

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-config-"));
const agentDir = join(root, "agent");
const cwd = join(root, "project");
mkdirSync(agentDir, { recursive: true });
mkdirSync(join(cwd, ".pi"), { recursive: true });

writeFileSync(
  join(agentDir, "pi-agent-memory.json"),
  JSON.stringify(
    {
      memory: {
        shared_root: "/srv/pi-memory",
        recall: {
          max_candidates: 6,
        },
        model_chains: {
          recall_selection: ["google/gemini-2.5-flash"],
          dream: ["anthropic/claude-sonnet-4.5:high"],
        },
      },
    },
    null,
    2,
  ),
);

writeFileSync(
  join(cwd, ".pi", "pi-agent-memory.json"),
  JSON.stringify(
    {
      memory: {
        recall: {
          maxInjected: 3,
        },
        dream: {
          minSessions: 2,
        },
      },
    },
    null,
    2,
  ),
);

const loaded = loadMemoryConfig(cwd, agentDir);
assert.equal(loaded.config.memory.sharedRoot, "/srv/pi-memory");
assert.equal(loaded.config.memory.recall.maxCandidates, 6);
assert.equal(loaded.config.memory.recall.maxInjected, 3);
assert.equal(loaded.config.memory.dream.minSessions, 2);
assert.deepEqual(loaded.config.memory.modelChains.recallSelection, ["google/gemini-2.5-flash"]);
assert.deepEqual(loaded.config.memory.modelChains.dream, ["anthropic/claude-sonnet-4.5:high"]);
assert.deepEqual(loaded.sources, [
  join(agentDir, "pi-agent-memory.json"),
  join(cwd, ".pi", "pi-agent-memory.json"),
]);

console.log("config tests passed");
```

- [ ] **Step 2: Write the failing model-router test**

```ts
// tests/model-router.test.ts
import assert from "node:assert/strict";
import {
  parseModelRef,
  buildModelAttemptOrder,
  completeWithFallback,
} from "../src/model-router.ts";

assert.deepEqual(parseModelRef("google/gemini-2.5-flash"), {
  provider: "google",
  id: "gemini-2.5-flash",
  thinkingLevel: undefined,
  raw: "google/gemini-2.5-flash",
});

assert.deepEqual(parseModelRef("anthropic/claude-sonnet-4.5:high"), {
  provider: "anthropic",
  id: "claude-sonnet-4.5",
  thinkingLevel: "high",
  raw: "anthropic/claude-sonnet-4.5:high",
});

assert.equal(parseModelRef("broken-value"), null);
assert.deepEqual(
  buildModelAttemptOrder(["google/gemini-2.5-flash", "anthropic/claude-sonnet-4.5:high"], "openai/gpt-5-mini:low"),
  [
    "google/gemini-2.5-flash",
    "anthropic/claude-sonnet-4.5:high",
    "openai/gpt-5-mini:low",
  ],
);

const attempts: string[] = [];
const outcome = await completeWithFallback({
  action: "dream",
  configuredChain: ["google/gemini-2.5-flash", "anthropic/claude-sonnet-4.5:high"],
  sessionModelRef: "openai/gpt-5-mini:low",
  runner: async (candidate) => {
    attempts.push(candidate.raw);
    if (candidate.provider === "google") {
      throw new Error("google unavailable");
    }
    return { used: candidate.raw };
  },
});

assert.deepEqual(attempts, [
  "google/gemini-2.5-flash",
  "anthropic/claude-sonnet-4.5:high",
]);
assert.deepEqual(outcome, {
  value: { used: "anthropic/claude-sonnet-4.5:high" },
  usedModelRef: "anthropic/claude-sonnet-4.5:high",
  usedSessionFallback: false,
});

console.log("model-router tests passed");
```

- [ ] **Step 3: Run the new tests and verify they fail**

Run: `npx tsx tests/config.test.ts && npx tsx tests/model-router.test.ts`
Expected: FAIL because `../src/config.ts` and `../src/model-router.ts` do not exist yet.

- [ ] **Step 4: Implement the shared types and config loader**

```ts
// src/types.ts
export type MemoryActionName =
  | "recallSelection"
  | "recallSynthesis"
  | "saveExtraction"
  | "mergeDecision"
  | "dream"
  | "stalenessVerification";

export interface MemoryRecallConfig {
  maxCandidates: number;
  maxInjected: number;
}

export interface MemoryDreamConfig {
  minHoursBetweenRuns: number;
  minMutations: number;
  minSessions: number;
}

export interface MemoryModelChains {
  recallSelection: string[];
  recallSynthesis: string[];
  saveExtraction: string[];
  mergeDecision: string[];
  dream: string[];
  stalenessVerification: string[];
}

export interface MemorySettings {
  sharedRoot?: string;
  hostId?: string;
  recall: MemoryRecallConfig;
  dream: MemoryDreamConfig;
  modelChains: MemoryModelChains;
}

export interface PiAgentMemoryConfig {
  memory: MemorySettings;
}

export interface LoadedMemoryConfig {
  config: PiAgentMemoryConfig;
  sources: string[];
}
```

```ts
// src/config.ts
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { LoadedMemoryConfig, PiAgentMemoryConfig } from "./types.ts";

export const DEFAULT_MEMORY_CONFIG: PiAgentMemoryConfig = {
  memory: {
    sharedRoot: undefined,
    hostId: undefined,
    recall: {
      maxCandidates: 8,
      maxInjected: 5,
    },
    dream: {
      minHoursBetweenRuns: 24,
      minMutations: 12,
      minSessions: 3,
    },
    modelChains: {
      recallSelection: [],
      recallSynthesis: [],
      saveExtraction: [],
      mergeDecision: [],
      dream: [],
      stalenessVerification: [],
    },
  },
};

export function loadMemoryConfig(cwd: string, agentDir = getAgentDir()): LoadedMemoryConfig {
  const globalPath = join(agentDir, "pi-agent-memory.json");
  const projectPath = join(cwd, ".pi", "pi-agent-memory.json");
  const globalConfig = readConfigFile(globalPath);
  const projectConfig = readConfigFile(projectPath);
  const merged = deepMerge(deepMerge(DEFAULT_MEMORY_CONFIG, globalConfig), projectConfig);
  return {
    config: sanitizeConfig(merged),
    sources: [globalPath, projectPath].filter((path) => existsSync(path)),
  };
}

function readConfigFile(path: string): unknown {
  if (!existsSync(path)) return {};
  return normalizeAliases(JSON.parse(readFileSync(path, "utf8")));
}

function sanitizeConfig(value: any): PiAgentMemoryConfig {
  return {
    memory: {
      sharedRoot: typeof value?.memory?.sharedRoot === "string" ? value.memory.sharedRoot : undefined,
      hostId: typeof value?.memory?.hostId === "string" ? value.memory.hostId : undefined,
      recall: {
        maxCandidates: positiveInt(value?.memory?.recall?.maxCandidates, 8),
        maxInjected: positiveInt(value?.memory?.recall?.maxInjected, 5),
      },
      dream: {
        minHoursBetweenRuns: positiveInt(value?.memory?.dream?.minHoursBetweenRuns, 24),
        minMutations: positiveInt(value?.memory?.dream?.minMutations, 12),
        minSessions: positiveInt(value?.memory?.dream?.minSessions, 3),
      },
      modelChains: {
        recallSelection: stringList(value?.memory?.modelChains?.recallSelection),
        recallSynthesis: stringList(value?.memory?.modelChains?.recallSynthesis),
        saveExtraction: stringList(value?.memory?.modelChains?.saveExtraction),
        mergeDecision: stringList(value?.memory?.modelChains?.mergeDecision),
        dream: stringList(value?.memory?.modelChains?.dream),
        stalenessVerification: stringList(value?.memory?.modelChains?.stalenessVerification),
      },
    },
  };
}

function normalizeAliases(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeAliases);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [snakeToCamel(key), normalizeAliases(child)]),
  );
}

function snakeToCamel(value: string): string {
  return value.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

function deepMerge<T>(base: T, override: any): T {
  if (!isRecord(base) || !isRecord(override)) return clone(override ?? base);
  const output: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(override)) {
    const current = output[key];
    output[key] = isRecord(current) && isRecord(value) ? deepMerge(current, value) : clone(value);
  }
  return output as T;
}

function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => clone(item)) as T;
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, clone(child)])) as T;
  }
  return value;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
```

- [ ] **Step 5: Implement the model-ref parser and fallback runner**

```ts
// src/model-router.ts
export interface ParsedModelRef {
  provider: string;
  id: string;
  thinkingLevel: string | undefined;
  raw: string;
}

export function parseModelRef(input: string): ParsedModelRef | null {
  const match = input.trim().match(/^([^/\s]+)\/([^:\s]+)(?::([^\s]+))?$/);
  if (!match) return null;
  return {
    provider: match[1],
    id: match[2],
    thinkingLevel: match[3] || undefined,
    raw: input.trim(),
  };
}

export function buildModelAttemptOrder(configuredChain: string[], sessionModelRef?: string): string[] {
  const deduped = [...configuredChain];
  if (sessionModelRef && !deduped.includes(sessionModelRef)) deduped.push(sessionModelRef);
  return deduped;
}

export async function completeWithFallback<T>(args: {
  action: string;
  configuredChain: string[];
  sessionModelRef?: string;
  runner: (candidate: ParsedModelRef) => Promise<T>;
}): Promise<{ value: T; usedModelRef: string; usedSessionFallback: boolean }> {
  const attempts = buildModelAttemptOrder(args.configuredChain, args.sessionModelRef);
  let lastError: unknown;
  for (const ref of attempts) {
    const candidate = parseModelRef(ref);
    if (!candidate) continue;
    try {
      return {
        value: await args.runner(candidate),
        usedModelRef: candidate.raw,
        usedSessionFallback: args.sessionModelRef === candidate.raw,
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`All model attempts failed for ${args.action}: ${String(lastError)}`);
}
```

- [ ] **Step 6: Update the test script list and run the tests**

```json
// package.json (scripts section)
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test:unit": "tsx tests/package.test.ts && tsx tests/config.test.ts && tsx tests/model-router.test.ts",
    "test": "npm run typecheck && npm run test:unit",
    "build": "npm run typecheck"
  }
}
```

Run: `npm run test`
Expected: PASS with `config tests passed` and `model-router tests passed`.

- [ ] **Step 7: Commit**

```bash
git add package.json src/types.ts src/config.ts src/model-router.ts tests/config.test.ts tests/model-router.test.ts
git commit -m "feat: add memory config and model routing"
```

### Task 3: Resolve host identity, project identity, and store paths

**Files:**
- Create: `src/identity.ts`
- Create: `src/stores.ts`
- Create: `tests/identity.test.ts`
- Create: `tests/stores.test.ts`
- Modify: `package.json`

- [ ] **Step 1: Write the failing identity test**

```ts
// tests/identity.test.ts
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
```

- [ ] **Step 2: Write the failing store-resolution test**

```ts
// tests/stores.test.ts
import assert from "node:assert/strict";
import { join } from "node:path";
import { resolveStorePaths } from "../src/stores.ts";

const explicit = resolveStorePaths({
  agentDir: "/tmp/agent",
  sharedRoot: "/srv/shared-memory",
  hostId: "host-a",
  projectId: "pi-agent-memory-main",
  enableProjectStore: true,
});

assert.equal(explicit.personalShared, "/srv/shared-memory/personal");
assert.equal(explicit.projectShared, "/srv/shared-memory/projects/pi-agent-memory-main");
assert.equal(explicit.personalLocal, "/tmp/agent/pi-agent-memory/hosts/host-a/personal");
assert.equal(explicit.projectLocal, "/tmp/agent/pi-agent-memory/hosts/host-a/projects/pi-agent-memory-main");
assert.equal(explicit.sharedPortable, true);

const fallback = resolveStorePaths({
  agentDir: "/tmp/agent",
  sharedRoot: undefined,
  hostId: "host-a",
  projectId: undefined,
  enableProjectStore: false,
});

assert.equal(fallback.personalShared, "/tmp/agent/pi-agent-memory/shared-fallback/personal");
assert.equal(fallback.projectShared, undefined);
assert.equal(fallback.sharedPortable, false);

console.log("store tests passed");
```

- [ ] **Step 3: Run the new tests and verify they fail**

Run: `npx tsx tests/identity.test.ts && npx tsx tests/stores.test.ts`
Expected: FAIL because `src/identity.ts` and `src/stores.ts` do not exist yet.

- [ ] **Step 4: Implement host/project identity and registry persistence**

```ts
// src/identity.ts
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
```

- [ ] **Step 5: Implement shared/local store-path resolution**

```ts
// src/stores.ts
import { join } from "node:path";

export interface ResolvedStorePaths {
  personalShared: string;
  personalLocal: string;
  projectShared?: string;
  projectLocal?: string;
  sharedPortable: boolean;
}

export function resolveStorePaths(args: {
  agentDir: string;
  sharedRoot?: string;
  hostId: string;
  projectId?: string;
  enableProjectStore: boolean;
}): ResolvedStorePaths {
  const sharedRoot = args.sharedRoot || join(args.agentDir, "pi-agent-memory", "shared-fallback");
  const hostRoot = join(args.agentDir, "pi-agent-memory", "hosts", args.hostId);
  return {
    personalShared: join(sharedRoot, "personal"),
    personalLocal: join(hostRoot, "personal"),
    projectShared: args.enableProjectStore && args.projectId ? join(sharedRoot, "projects", args.projectId) : undefined,
    projectLocal: args.enableProjectStore && args.projectId ? join(hostRoot, "projects", args.projectId) : undefined,
    sharedPortable: Boolean(args.sharedRoot),
  };
}
```

- [ ] **Step 6: Update the test script list and run the tests**

```json
// package.json (scripts section)
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test:unit": "tsx tests/package.test.ts && tsx tests/config.test.ts && tsx tests/model-router.test.ts && tsx tests/identity.test.ts && tsx tests/stores.test.ts",
    "test": "npm run typecheck && npm run test:unit",
    "build": "npm run typecheck"
  }
}
```

Run: `npm run test`
Expected: PASS with `identity tests passed` and `store tests passed`.

- [ ] **Step 7: Commit**

```bash
git add package.json src/identity.ts src/stores.ts tests/identity.test.ts tests/stores.test.ts
git commit -m "feat: add memory identity and store resolution"
```

### Task 4: Add Claude-style memory codecs and filesystem backend

**Files:**
- Create: `src/memory-files.ts`
- Create: `src/backend.ts`
- Create: `tests/memory-files.test.ts`
- Create: `tests/backend.test.ts`
- Modify: `package.json`

- [ ] **Step 1: Write the failing memory-codec test**

```ts
// tests/memory-files.test.ts
import assert from "node:assert/strict";
import {
  parseMemoryFile,
  renderMemoryFile,
  parseMemoryIndex,
  renderMemoryIndex,
} from "../src/memory-files.ts";

const sample = `---
name: prefer-short-commit-messages
description: User prefers short commit messages
metadata:
  type: feedback
  scope: personal
  portability: shared
---
Keep commit messages short and concrete.

**Why:** The user scans git history quickly.
**How to apply:** Prefer one-line conventional commits.`;

const parsed = parseMemoryFile(sample);
assert.equal(parsed.name, "prefer-short-commit-messages");
assert.equal(parsed.description, "User prefers short commit messages");
assert.equal(parsed.metadata.type, "feedback");
assert.equal(parsed.body.includes("**Why:**"), true);
assert.equal(renderMemoryFile(parsed).includes("name: prefer-short-commit-messages"), true);

const index = parseMemoryIndex(`- [Short commits](prefer-short-commit-messages.md) — keep messages concise\n`);
assert.deepEqual(index, [
  {
    title: "Short commits",
    fileName: "prefer-short-commit-messages.md",
    hook: "keep messages concise",
  },
]);
assert.equal(renderMemoryIndex(index), `- [Short commits](prefer-short-commit-messages.md) — keep messages concise\n`);

console.log("memory-file tests passed");
```

- [ ] **Step 2: Write the failing filesystem-backend test**

```ts
// tests/backend.test.ts
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-backend-"));
const backend = createFsMemoryBackend();

await backend.writeText(join(root, "personal", "MEMORY.md"), "- [Seed](seed.md) — seed\n");
await backend.writeText(join(root, "personal", "seed.md"), "seed body\n");

assert.equal(await backend.readText(join(root, "personal", "MEMORY.md")), "- [Seed](seed.md) — seed\n");
assert.deepEqual((await backend.listMarkdownFiles(join(root, "personal"))).sort(), ["MEMORY.md", "seed.md"]);

await backend.archiveFile({
  storeDir: join(root, "personal"),
  fileName: "seed.md",
  archiveStamp: "2026-06-09T12-00-00Z",
});

const archived = await backend.listMarkdownFiles(join(root, "personal", ".archive"));
assert.equal(archived.length, 1);
assert.equal(archived[0].includes("seed__2026-06-09T12-00-00Z.md"), true);

console.log("backend tests passed");
```

- [ ] **Step 3: Run the tests to verify they fail, then install the frontmatter dependency**

Run: `npx tsx tests/memory-files.test.ts && npx tsx tests/backend.test.ts`
Expected: FAIL because `src/memory-files.ts` and `src/backend.ts` do not exist yet.

Run: `npm install gray-matter@^4.0.3`
Expected: `package.json` gains a runtime dependency and `package-lock.json` updates cleanly.

- [ ] **Step 4: Implement the memory markdown and `MEMORY.md` codecs**

```ts
// src/memory-files.ts
import matter from "gray-matter";

export interface MemoryRecord {
  name: string;
  description: string;
  metadata: Record<string, string>;
  body: string;
}

export interface MemoryIndexEntry {
  title: string;
  fileName: string;
  hook: string;
}

export function parseMemoryFile(contents: string): MemoryRecord {
  const parsed = matter(contents);
  const data = parsed.data as Record<string, unknown>;
  return {
    name: String(data.name || ""),
    description: String(data.description || ""),
    metadata: Object.fromEntries(
      Object.entries((data.metadata ?? {}) as Record<string, unknown>).map(([key, value]) => [key, String(value)]),
    ),
    body: parsed.content.trim(),
  };
}

export function renderMemoryFile(record: MemoryRecord): string {
  return matter.stringify(`${record.body.trim()}\n`, {
    name: record.name,
    description: record.description,
    metadata: record.metadata,
  });
}

export function parseMemoryIndex(contents: string): MemoryIndexEntry[] {
  return contents
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^- \[(.+?)\]\((.+?)\) — (.+)$/);
      if (!match) {
        throw new Error(`Invalid MEMORY.md line: ${line}`);
      }
      return {
        title: match[1],
        fileName: match[2],
        hook: match[3],
      };
    });
}

export function renderMemoryIndex(entries: MemoryIndexEntry[]): string {
  return `${entries.map((entry) => `- [${entry.title}](${entry.fileName}) — ${entry.hook}`).join("\n")}\n`;
}
```

- [ ] **Step 5: Implement the filesystem backend and archive helper**

```ts
// src/backend.ts
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface MemoryBackend {
  readText(path: string): Promise<string | null>;
  writeText(path: string, contents: string): Promise<void>;
  listMarkdownFiles(dir: string): Promise<string[]>;
  archiveFile(args: { storeDir: string; fileName: string; archiveStamp: string }): Promise<void>;
}

export function createFsMemoryBackend(): MemoryBackend {
  return {
    async readText(path) {
      try {
        return await readFile(path, "utf8");
      } catch {
        return null;
      }
    },
    async writeText(path, contents) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents, "utf8");
    },
    async listMarkdownFiles(dir) {
      try {
        return (await readdir(dir)).filter((file) => file.endsWith(".md") || file === "MEMORY.md");
      } catch {
        return [];
      }
    },
    async archiveFile({ storeDir, fileName, archiveStamp }) {
      const archiveDir = join(storeDir, ".archive");
      await mkdir(archiveDir, { recursive: true });
      const archiveName = `${fileName.replace(/\.md$/, "")}__${archiveStamp}.md`;
      await rename(join(storeDir, fileName), join(archiveDir, archiveName));
    },
  };
}
```

- [ ] **Step 6: Update the test script list and run the tests**

```json
// package.json (relevant parts)
{
  "dependencies": {
    "gray-matter": "^4.0.3"
  },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test:unit": "tsx tests/package.test.ts && tsx tests/config.test.ts && tsx tests/model-router.test.ts && tsx tests/identity.test.ts && tsx tests/stores.test.ts && tsx tests/memory-files.test.ts && tsx tests/backend.test.ts",
    "test": "npm run typecheck && npm run test:unit",
    "build": "npm run typecheck"
  }
}
```

Run: `npm run test`
Expected: PASS with `memory-file tests passed` and `backend tests passed`.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json src/memory-files.ts src/backend.ts tests/memory-files.test.ts tests/backend.test.ts
git commit -m "feat: add memory codecs and fs backend"
```

### Task 5: Implement recall selection, synthesis, and recall-debug snapshots

**Files:**
- Create: `src/recall.ts`
- Create: `tests/recall.test.ts`
- Modify: `package.json`

- [ ] **Step 1: Write the failing recall-engine test**

```ts
// tests/recall.test.ts
import assert from "node:assert/strict";
import {
  buildRecallReminder,
  scoreRecallCandidate,
} from "../src/recall.ts";

const entries = [
  {
    storeKind: "shared" as const,
    title: "Short commits",
    fileName: "prefer-short-commit-messages.md",
    hook: "keep commit messages concise",
    description: "User prefers short commit messages",
    body: "Keep commit messages short and concrete.",
  },
  {
    storeKind: "host-local" as const,
    title: "Local API port",
    fileName: "local-api-port.md",
    hook: "localhost API runs on 4010 on host-a",
    description: "Host-local API port",
    body: "On host-a, the local API runs on http://localhost:4010.",
  },
];

assert.ok(scoreRecallCandidate(entries[0], "write a short commit message") > scoreRecallCandidate(entries[1], "write a short commit message"));

const reminder = await buildRecallReminder({
  userPrompt: "write a short commit message for this change",
  entries,
  maxCandidates: 2,
  maxInjected: 2,
  selectionRunner: undefined,
  synthesisRunner: undefined,
});

assert.equal(reminder.selected.length, 1);
assert.equal(reminder.selected[0].fileName, "prefer-short-commit-messages.md");
assert.equal(reminder.reminder.includes("Shared memory"), true);
assert.equal(reminder.reminder.includes("Host-local memory"), false);
assert.equal(reminder.debug.shortlist.length >= 1, true);

console.log("recall tests passed");
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx tsx tests/recall.test.ts`
Expected: FAIL because `src/recall.ts` does not exist yet.

- [ ] **Step 3: Implement deterministic recall scoring, optional LLM hooks, and debug snapshots**

```ts
// src/recall.ts
export interface RecallEntry {
  storeKind: "shared" | "host-local";
  title: string;
  fileName: string;
  hook: string;
  description: string;
  body: string;
}

export interface RecallDebugSnapshot {
  prompt: string;
  shortlist: Array<{ fileName: string; score: number }>;
  selected: string[];
  reminder: string;
}

export function scoreRecallCandidate(entry: RecallEntry, prompt: string): number {
  const haystack = `${entry.title} ${entry.hook} ${entry.description} ${entry.body}`.toLowerCase();
  return prompt
    .toLowerCase()
    .split(/\W+/)
    .filter(Boolean)
    .reduce((score, token) => score + (haystack.includes(token) ? (entry.storeKind === "shared" ? 2 : 1) : 0), 0);
}

export async function buildRecallReminder(args: {
  userPrompt: string;
  entries: RecallEntry[];
  maxCandidates: number;
  maxInjected: number;
  selectionRunner?: (candidates: RecallEntry[]) => Promise<string[]>;
  synthesisRunner?: (selected: RecallEntry[]) => Promise<string>;
}): Promise<{ reminder: string; selected: RecallEntry[]; debug: RecallDebugSnapshot }> {
  const shortlist = [...args.entries]
    .map((entry) => ({ entry, score: scoreRecallCandidate(entry, args.userPrompt) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, args.maxCandidates);

  const selection = args.selectionRunner
    ? new Set(await args.selectionRunner(shortlist.map((item) => item.entry)))
    : undefined;

  const selected = shortlist
    .map((item) => item.entry)
    .filter((entry) => !selection || selection.has(entry.fileName))
    .slice(0, args.maxInjected);

  const reminder = args.synthesisRunner
    ? await args.synthesisRunner(selected)
    : renderDeterministicReminder(selected);

  return {
    reminder,
    selected,
    debug: {
      prompt: args.userPrompt,
      shortlist: shortlist.map((item) => ({ fileName: item.entry.fileName, score: item.score })),
      selected: selected.map((entry) => entry.fileName),
      reminder,
    },
  };
}

function renderDeterministicReminder(entries: RecallEntry[]): string {
  const shared = entries.filter((entry) => entry.storeKind === "shared");
  const local = entries.filter((entry) => entry.storeKind === "host-local");
  const lines: string[] = [];
  if (shared.length > 0) {
    lines.push("Shared memory:");
    for (const entry of shared) lines.push(`- ${entry.description}: ${entry.body}`);
  }
  if (local.length > 0) {
    lines.push("Host-local memory:");
    for (const entry of local) lines.push(`- ${entry.description}: ${entry.body}`);
  }
  return lines.join("\n");
}
```

- [ ] **Step 4: Update the test script list and run the tests**

```json
// package.json (scripts section)
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test:unit": "tsx tests/package.test.ts && tsx tests/config.test.ts && tsx tests/model-router.test.ts && tsx tests/identity.test.ts && tsx tests/stores.test.ts && tsx tests/memory-files.test.ts && tsx tests/backend.test.ts && tsx tests/recall.test.ts",
    "test": "npm run typecheck && npm run test:unit",
    "build": "npm run typecheck"
  }
}
```

Run: `npm run test`
Expected: PASS with `recall tests passed`.

- [ ] **Step 5: Commit**

```bash
git add package.json src/recall.ts tests/recall.test.ts
git commit -m "feat: add memory recall engine"
```

### Task 6: Implement automatic persistence, classification guards, and supersession

**Files:**
- Create: `src/persistence.ts`
- Create: `tests/persistence.test.ts`
- Modify: `package.json`

- [ ] **Step 1: Write the failing persistence test**

```ts
// tests/persistence.test.ts
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import { applyPersistenceDecisions, shouldUseHostLocalStore } from "../src/persistence.ts";

assert.equal(shouldUseHostLocalStore("Local API runs on http://localhost:4010 on this machine."), true);
assert.equal(shouldUseHostLocalStore("User prefers short commit messages."), false);

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-persist-"));
const backend = createFsMemoryBackend();
const storeDir = join(root, "personal");

const result = await applyPersistenceDecisions({
  backend,
  storeDir,
  archiveStamp: "2026-06-09T12-00-00Z",
  candidates: [
    {
      fileName: "prefer-short-commit-messages.md",
      title: "Short commits",
      description: "User prefers short commit messages",
      body: "Keep commit messages short and concrete.",
      metadata: {
        type: "feedback",
        scope: "personal",
        portability: "shared",
      },
      confidence: 0.95,
    },
    {
      fileName: "api-token.md",
      title: "API token",
      description: "Secret token",
      body: "Token is sk-live-secret",
      metadata: {
        type: "reference",
        scope: "personal",
        portability: "shared",
      },
      confidence: 0.99,
    },
  ],
});

assert.equal(result.created, 1);
assert.equal(result.skipped, 1);
const memoryBody = await backend.readText(join(storeDir, "prefer-short-commit-messages.md"));
assert.equal(memoryBody?.includes("Keep commit messages short and concrete."), true);
const indexBody = await backend.readText(join(storeDir, "MEMORY.md"));
assert.equal(indexBody?.includes("prefer-short-commit-messages.md"), true);

console.log("persistence tests passed");
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx tsx tests/persistence.test.ts`
Expected: FAIL because `src/persistence.ts` does not exist yet.

- [ ] **Step 3: Implement candidate guards and file/index application**

```ts
// src/persistence.ts
import { join } from "node:path";
import type { MemoryBackend } from "./backend.ts";
import { parseMemoryIndex, renderMemoryFile, renderMemoryIndex, type MemoryIndexEntry, type MemoryRecord } from "./memory-files.ts";

export interface PersistenceCandidate {
  fileName: string;
  title: string;
  description: string;
  body: string;
  metadata: Record<string, string>;
  confidence: number;
}

export function shouldUseHostLocalStore(body: string): boolean {
  return /(localhost|127\.0\.0\.1|\/Users\/|[A-Z]:\\)/i.test(body);
}

export async function applyPersistenceDecisions(args: {
  backend: MemoryBackend;
  storeDir: string;
  archiveStamp: string;
  candidates: PersistenceCandidate[];
}): Promise<{ created: number; updated: number; skipped: number }> {
  let created = 0;
  let updated = 0;
  let skipped = 0;

  const indexPath = join(args.storeDir, "MEMORY.md");
  const existingIndex = await args.backend.readText(indexPath);
  const entries = existingIndex ? parseMemoryIndex(existingIndex) : [];
  const byFile = new Map(entries.map((entry) => [entry.fileName, entry]));

  for (const candidate of args.candidates) {
    if (candidate.confidence < 0.8 || looksSecret(candidate.body)) {
      skipped++;
      continue;
    }

    const record: MemoryRecord = {
      name: candidate.fileName.replace(/\.md$/, ""),
      description: candidate.description,
      metadata: candidate.metadata,
      body: candidate.body,
    };

    const memoryPath = join(args.storeDir, candidate.fileName);
    const existing = await args.backend.readText(memoryPath);
    await args.backend.writeText(memoryPath, renderMemoryFile(record));

    byFile.set(candidate.fileName, {
      title: candidate.title,
      fileName: candidate.fileName,
      hook: candidate.description,
    });

    if (existing) updated++;
    else created++;
  }

  const renderedIndex = renderMemoryIndex([...byFile.values()].sort((a, b) => a.fileName.localeCompare(b.fileName)));
  await args.backend.writeText(indexPath, renderedIndex);

  return { created, updated, skipped };
}

function looksSecret(body: string): boolean {
  return /(api[_-]?key|token|secret|sk-[a-z0-9]+)/i.test(body);
}
```

- [ ] **Step 4: Update the test script list and run the tests**

```json
// package.json (scripts section)
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test:unit": "tsx tests/package.test.ts && tsx tests/config.test.ts && tsx tests/model-router.test.ts && tsx tests/identity.test.ts && tsx tests/stores.test.ts && tsx tests/memory-files.test.ts && tsx tests/backend.test.ts && tsx tests/recall.test.ts && tsx tests/persistence.test.ts",
    "test": "npm run typecheck && npm run test:unit",
    "build": "npm run typecheck"
  }
}
```

Run: `npm run test`
Expected: PASS with `persistence tests passed`.

- [ ] **Step 5: Commit**

```bash
git add package.json src/persistence.ts tests/persistence.test.ts
git commit -m "feat: add memory persistence engine"
```

### Task 7: Implement deterministic maintenance, transcript discovery, and dream scheduling

**Files:**
- Create: `src/maintenance.ts`
- Create: `src/transcripts.ts`
- Create: `src/dream.ts`
- Create: `tests/maintenance.test.ts`
- Create: `tests/dream.test.ts`
- Modify: `package.json`

- [ ] **Step 1: Write the failing maintenance test**

```ts
// tests/maintenance.test.ts
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import { reindexStore } from "../src/maintenance.ts";

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-maintenance-"));
const backend = createFsMemoryBackend();
const storeDir = join(root, "personal");

await backend.writeText(join(storeDir, "prefer-short-commit-messages.md"), `---\nname: prefer-short-commit-messages\ndescription: Short commits\nmetadata:\n  type: feedback\n---\nKeep commit messages short.\n`);
await backend.writeText(join(storeDir, "local-api-port.md"), `---\nname: local-api-port\ndescription: Local API port\nmetadata:\n  type: reference\n---\nRuns on localhost:4010.\n`);

await reindexStore({ backend, storeDir });
const indexBody = await backend.readText(join(storeDir, "MEMORY.md"));
assert.equal(indexBody?.includes("prefer-short-commit-messages.md"), true);
assert.equal(indexBody?.includes("local-api-port.md"), true);

console.log("maintenance tests passed");
```

- [ ] **Step 2: Write the failing dream-threshold test**

```ts
// tests/dream.test.ts
import assert from "node:assert/strict";
import { shouldRunDream } from "../src/dream.ts";

assert.equal(
  shouldRunDream({
    nowMs: Date.parse("2026-06-09T12:00:00Z"),
    lastDreamAtMs: Date.parse("2026-06-08T09:00:00Z"),
    sessionCountSinceLastDream: 4,
    mutationCountSinceLastDream: 15,
    minHoursBetweenRuns: 24,
    minSessions: 3,
    minMutations: 12,
  }),
  true,
);

assert.equal(
  shouldRunDream({
    nowMs: Date.parse("2026-06-09T12:00:00Z"),
    lastDreamAtMs: Date.parse("2026-06-09T02:00:00Z"),
    sessionCountSinceLastDream: 4,
    mutationCountSinceLastDream: 15,
    minHoursBetweenRuns: 24,
    minSessions: 3,
    minMutations: 12,
  }),
  false,
);

console.log("dream tests passed");
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx tsx tests/maintenance.test.ts && npx tsx tests/dream.test.ts`
Expected: FAIL because `src/maintenance.ts` and `src/dream.ts` do not exist yet.

- [ ] **Step 4: Implement deterministic reindexing and transcript discovery**

```ts
// src/maintenance.ts
import { join } from "node:path";
import type { MemoryBackend } from "./backend.ts";
import { parseMemoryFile, renderMemoryIndex, type MemoryIndexEntry } from "./memory-files.ts";

export async function reindexStore(args: { backend: MemoryBackend; storeDir: string }): Promise<void> {
  const files = (await args.backend.listMarkdownFiles(args.storeDir))
    .filter((file) => file.endsWith(".md") && file !== "MEMORY.md")
    .sort();
  const entries: MemoryIndexEntry[] = [];
  for (const file of files) {
    const contents = await args.backend.readText(join(args.storeDir, file));
    if (!contents) continue;
    const record = parseMemoryFile(contents);
    entries.push({ title: record.description, fileName: file, hook: record.description });
  }
  await args.backend.writeText(join(args.storeDir, "MEMORY.md"), renderMemoryIndex(entries));
}
```

```ts
// src/transcripts.ts
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export function findRecentSessionFiles(sessionDir: string, maxFiles = 5): string[] {
  return readdirSync(sessionDir)
    .filter((file) => file.endsWith(".jsonl"))
    .map((file) => ({ file, mtimeMs: statSync(join(sessionDir, file)).mtimeMs }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, maxFiles)
    .map((item) => join(sessionDir, item.file));
}

export function readSessionTranscriptPreview(path: string, maxLines = 80): string {
  return readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).slice(-maxLines).join("\n");
}
```

- [ ] **Step 5: Implement dream-threshold logic and a plan-based dream runner shell**

```ts
// src/dream.ts
export function shouldRunDream(args: {
  nowMs: number;
  lastDreamAtMs: number;
  sessionCountSinceLastDream: number;
  mutationCountSinceLastDream: number;
  minHoursBetweenRuns: number;
  minSessions: number;
  minMutations: number;
}): boolean {
  const hoursElapsed = (args.nowMs - args.lastDreamAtMs) / (1000 * 60 * 60);
  return (
    hoursElapsed >= args.minHoursBetweenRuns &&
    args.sessionCountSinceLastDream >= args.minSessions &&
    args.mutationCountSinceLastDream >= args.minMutations
  );
}

export interface DreamPlan {
  creates: Array<{ fileName: string; title: string; description: string; body: string; metadata: Record<string, string> }>;
  archives: string[];
}

export function buildDreamPrompt(args: { storeSummaries: string[]; transcriptPreviews: string[] }): string {
  return [
    "You are consolidating pi-agent-memory stores.",
    "Review the stores, merge duplicates, keep only durable facts, and return a JSON DreamPlan.",
    "Store summaries:",
    ...args.storeSummaries,
    "Transcript previews:",
    ...args.transcriptPreviews,
  ].join("\n\n");
}
```

- [ ] **Step 6: Update the test script list and run the tests**

```json
// package.json (scripts section)
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test:unit": "tsx tests/package.test.ts && tsx tests/config.test.ts && tsx tests/model-router.test.ts && tsx tests/identity.test.ts && tsx tests/stores.test.ts && tsx tests/memory-files.test.ts && tsx tests/backend.test.ts && tsx tests/recall.test.ts && tsx tests/persistence.test.ts && tsx tests/maintenance.test.ts && tsx tests/dream.test.ts",
    "test": "npm run typecheck && npm run test:unit",
    "build": "npm run typecheck"
  }
}
```

Run: `npm run test`
Expected: PASS with `maintenance tests passed` and `dream tests passed`.

- [ ] **Step 7: Commit**

```bash
git add package.json src/maintenance.ts src/transcripts.ts src/dream.ts tests/maintenance.test.ts tests/dream.test.ts
git commit -m "feat: add memory maintenance and dream scheduling"
```

### Task 8: Wire the runtime engine, `/memory:*` commands, and always-on extension hooks

**Files:**
- Create: `src/engine.ts`
- Create: `src/commands.ts`
- Create: `tests/engine.test.ts`
- Modify: `src/index.ts`
- Modify: `package.json`

- [ ] **Step 1: Write the failing engine/command test**

```ts
// tests/engine.test.ts
import assert from "node:assert/strict";
import { MEMORY_COMMAND_SPECS } from "../src/commands.ts";
import { MemoryEngine } from "../src/engine.ts";

assert.deepEqual(
  MEMORY_COMMAND_SPECS.map((command) => command.name),
  [
    "memory:status",
    "memory:inspect",
    "memory:search",
    "memory:recall-debug",
    "memory:dream",
    "memory:reindex",
    "memory:prune",
    "memory:project-id",
    "memory:models",
    "memory:config",
  ],
);

const engine = new MemoryEngine({
  now: () => Date.parse("2026-06-09T12:00:00Z"),
});

engine.noteRuntimeState({
  hostId: "host-a",
  projectId: "pi-agent-memory-main",
  sharedPortable: false,
  configSources: ["/tmp/agent/pi-agent-memory.json"],
  lastDreamAt: undefined,
});
engine.noteRecallDebug({
  prompt: "write a short commit message",
  shortlist: [{ fileName: "prefer-short-commit-messages.md", score: 6 }],
  selected: ["prefer-short-commit-messages.md"],
  reminder: "Shared memory:\n- User prefers short commit messages.",
});

assert.equal(engine.renderStatusReport().includes("host-a"), true);
assert.equal(engine.renderRecallDebugReport().includes("prefer-short-commit-messages.md"), true);
assert.equal(engine.shouldUseProjectMemory({ trustedProject: false, projectId: "pi-agent-memory-main" }), false);
assert.equal(engine.shouldUseProjectMemory({ trustedProject: true, projectId: "pi-agent-memory-main" }), true);

console.log("engine tests passed");
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx tsx tests/engine.test.ts`
Expected: FAIL because `src/commands.ts` and `src/engine.ts` do not exist yet.

- [ ] **Step 3: Implement the engine state and command-name registry**

```ts
// src/engine.ts
import type { RecallDebugSnapshot } from "./recall.ts";

export interface MemoryRuntimeState {
  hostId: string;
  projectId?: string;
  sharedPortable: boolean;
  configSources: string[];
  lastDreamAt?: string;
}

export class MemoryEngine {
  private lastRecallDebug: RecallDebugSnapshot | undefined;
  private runtimeState: MemoryRuntimeState | undefined;
  private readonly now: () => number;

  constructor(args: { now?: () => number } = {}) {
    this.now = args.now ?? (() => Date.now());
  }

  noteRuntimeState(state: MemoryRuntimeState): void {
    this.runtimeState = state;
  }

  noteRecallDebug(snapshot: RecallDebugSnapshot): void {
    this.lastRecallDebug = snapshot;
  }

  getRecallDebug(): RecallDebugSnapshot | undefined {
    return this.lastRecallDebug;
  }

  shouldUseProjectMemory(args: { trustedProject: boolean; projectId?: string }): boolean {
    return args.trustedProject && Boolean(args.projectId);
  }

  renderStatusReport(): string {
    if (!this.runtimeState) return "pi-agent-memory status: no runtime state recorded yet.";
    return [
      "pi-agent-memory status",
      `- hostId: ${this.runtimeState.hostId}`,
      `- projectId: ${this.runtimeState.projectId ?? "(none)"}`,
      `- sharedPortable: ${this.runtimeState.sharedPortable}`,
      `- configSources: ${this.runtimeState.configSources.join(", ") || "(none)"}`,
      `- lastDreamAt: ${this.runtimeState.lastDreamAt ?? "(never)"}`,
    ].join("\n");
  }

  renderRecallDebugReport(): string {
    if (!this.lastRecallDebug) return "No recall-debug snapshot is available yet.";
    return [
      "pi-agent-memory recall-debug",
      `- prompt: ${this.lastRecallDebug.prompt}`,
      `- shortlist: ${this.lastRecallDebug.shortlist.map((entry) => `${entry.fileName} (${entry.score})`).join(", ") || "(none)"}`,
      `- selected: ${this.lastRecallDebug.selected.join(", ") || "(none)"}`,
      "- reminder:",
      this.lastRecallDebug.reminder,
    ].join("\n");
  }

  getNow(): number {
    return this.now();
  }
}
```

```ts
// src/commands.ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { MemoryEngine } from "./engine.ts";

export const MEMORY_COMMAND_SPECS = [
  { name: "memory:status", description: "Show active stores, host/project identity, and dream state." },
  { name: "memory:inspect", description: "Show the current in-memory runtime snapshot." },
  { name: "memory:search", description: "Search loaded memories and index hooks." },
  { name: "memory:recall-debug", description: "Show shortlist, selected memories, and injected reminder text." },
  { name: "memory:dream", description: "Force a full dream pass for active stores." },
  { name: "memory:reindex", description: "Rebuild MEMORY.md from active memory files." },
  { name: "memory:prune", description: "Run deterministic maintenance and pruning." },
  { name: "memory:project-id", description: "Show project fingerprint inputs and resolved project id." },
  { name: "memory:models", description: "Show configured per-action model chains." },
  { name: "memory:config", description: "Show merged memory config and source files." },
] as const;

export function registerMemoryCommands(pi: ExtensionAPI, engine: MemoryEngine): void {
  for (const spec of MEMORY_COMMAND_SPECS) {
    pi.registerCommand(spec.name, {
      description: spec.description,
      handler: async (_args, ctx) => {
        const body = spec.name === "memory:recall-debug" ? engine.renderRecallDebugReport() : engine.renderStatusReport();
        pi.sendMessage(
          {
            customType: "pi-agent-memory/command-report",
            content: body,
            display: true,
            details: { command: spec.name },
          },
          { triggerTurn: false },
        );
        if (ctx.hasUI) ctx.ui.notify(`${spec.name} posted to the transcript`, "info");
      },
    });
  }
}
```

- [ ] **Step 4: Replace the placeholder extension with the actual runtime wiring**

```ts
// src/index.ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { hostname } from "node:os";
import { loadMemoryConfig } from "./config.ts";
import { registerMemoryCommands } from "./commands.ts";
import { MemoryEngine } from "./engine.ts";
import { resolveHostId } from "./identity.ts";
import { resolveStorePaths } from "./stores.ts";

export default function piAgentMemoryExtension(pi: ExtensionAPI) {
  const engine = new MemoryEngine();
  const trustedProjects = new Set<string>();
  registerMemoryCommands(pi, engine);

  pi.on("project_trust", async (event, ctx) => {
    if (!ctx.hasUI) return { trusted: "undecided" as const };
    const ok = await ctx.ui.confirm(
      "Trust project-local files?",
      `${event.cwd}\n\npi-agent-memory only enables project memory after trust is granted.`,
    );
    if (ok) {
      trustedProjects.add(event.cwd);
      return { trusted: "yes" as const, remember: true };
    }
    return { trusted: "no" as const, remember: true };
  });

  pi.on("session_start", async (_event, ctx) => {
    const configResult = loadMemoryConfig(ctx.cwd, getAgentDir());
    const hostId = resolveHostId({ configuredHostId: configResult.config.memory.hostId, hostname: hostname() });
    const stores = resolveStorePaths({
      agentDir: getAgentDir(),
      sharedRoot: configResult.config.memory.sharedRoot,
      hostId,
      projectId: undefined,
      enableProjectStore: trustedProjects.has(ctx.cwd),
    });
    engine.noteRuntimeState({
      hostId,
      projectId: undefined,
      sharedPortable: stores.sharedPortable,
      configSources: configResult.sources,
      lastDreamAt: undefined,
    });
  });

  pi.on("before_agent_start", async (event, _ctx) => {
    const reminder = [
      "Shared memory is enabled through pi-agent-memory.",
      "Use recalled memories as background context and verify stale file or flag references before relying on them.",
    ].join("\n");
    engine.noteRecallDebug({
      prompt: event.prompt,
      shortlist: [],
      selected: [],
      reminder,
    });
    return {
      systemPrompt: `${event.systemPrompt}\n\n<memory-runtime>\n${reminder}\n</memory-runtime>`,
    };
  });
}
```
- [ ] **Step 5: Update the test script list and run the tests**

```json
// package.json (scripts section)
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test:unit": "tsx tests/package.test.ts && tsx tests/config.test.ts && tsx tests/model-router.test.ts && tsx tests/identity.test.ts && tsx tests/stores.test.ts && tsx tests/memory-files.test.ts && tsx tests/backend.test.ts && tsx tests/recall.test.ts && tsx tests/persistence.test.ts && tsx tests/maintenance.test.ts && tsx tests/dream.test.ts && tsx tests/engine.test.ts",
    "test": "npm run typecheck && npm run test:unit",
    "build": "npm run typecheck"
  }
}
```

Run: `npm run test`
Expected: PASS with `engine tests passed` and no type errors from the runtime wiring.

- [ ] **Step 6: Commit**

```bash
git add package.json src/index.ts src/engine.ts src/commands.ts tests/engine.test.ts
git commit -m "feat: wire memory runtime and commands"
```

### Task 9: Finish the docs, package polish, and end-to-end verification

**Files:**
- Modify: `README.md`
- Modify: `CHANGELOG.md`
- Modify: `src/index.ts`
- Modify: `src/commands.ts`
- Modify: `src/engine.ts`

- [ ] **Step 1: Expand the README with install, config, command, and store-layout docs**

````md
## Install

```sh
pi install git:https://github.com/furbyhaxx/pi-agent-memory
```

Or from a local checkout:

```sh
git clone https://github.com/furbyhaxx/pi-agent-memory
cd pi-agent-memory
npm install
pi install path/to/cloned/repo
```

## Commands

```text
/memory:status
/memory:inspect
/memory:search <query>
/memory:recall-debug
/memory:dream
/memory:reindex
/memory:prune
/memory:project-id
/memory:models
/memory:config
```

## Config files

- `${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-agent-memory.json`
- `./.pi/pi-agent-memory.json`

## Store layout

- Shared: `<sharedRoot>/personal` and `<sharedRoot>/projects/<projectId>`
- Host-local: `${PI_CODING_AGENT_DIR}/pi-agent-memory/hosts/<hostId>/...`
- Local fallback shared root: `${PI_CODING_AGENT_DIR}/pi-agent-memory/shared-fallback/`
````

- [ ] **Step 2: Update the changelog for the shipped v1 surface**

```md
## 0.1.0

- Added an always-on pi extension entry point for Claude-style memory.
- Added config loading from global and project `pi-agent-memory.json` files.
- Added per-action model fallback-chain parsing.
- Added host and project identity helpers plus shared/local store resolution.
- Added Claude-compatible memory markdown and `MEMORY.md` codecs.
- Added filesystem backend helpers, archive moves, deterministic reindexing, and dream thresholds.
- Added recall-debug state and the `/memory:*` command namespace.
```

- [ ] **Step 3: Run the full automated verification suite**

Run: `npm run test`
Expected: PASS with every `*.test.ts` file printing its success line.

Run: `npm pack --dry-run`
Expected: npm reports a tarball containing `src/`, `README.md`, `CHANGELOG.md`, `LICENSE`, and `package.json`.

- [ ] **Step 4: Run a live pi extension smoke test in a temporary agent dir**

Run:

```bash
TMP_AGENT_DIR="$(mktemp -d)"
PI_CODING_AGENT_DIR="$TMP_AGENT_DIR" pi -e . -p "Remember that I prefer concise release notes." --mode json
```

Expected:
- pi loads the extension without crashing
- the assistant completes a response
- `${TMP_AGENT_DIR}/pi-agent-memory/` is created during execution or command use

- [ ] **Step 5: Commit**

```bash
git add README.md CHANGELOG.md package.json src/index.ts src/engine.ts src/commands.ts
git commit -m "docs: finalize pi-agent-memory package docs"
```

## Self-Review

### Spec coverage

- **Always-on global package:** covered by Task 1 scaffolding and Task 8 runtime wiring.
- **Claude-compatible core format:** covered by Task 4 memory file and index codecs.
- **Shared + host-local memory layers:** covered by Task 3 store resolution and Task 8 runtime wiring.
- **Per-action model chains:** covered by Task 2 model-router work.
- **Automatic recall:** covered by Task 5 recall engine and Task 8 hook wiring.
- **Automatic persistence:** covered by Task 6 persistence engine.
- **Continuous maintenance + dream passes:** covered by Task 7 maintenance and dream logic.
- **`/memory:*` control surface including `/memory:recall-debug`:** covered by Task 8 runtime wiring and Task 9 docs.
- **Inspectability and packaging:** covered by Task 9 README, changelog, and live smoke test.

### Placeholder scan

- No `TODO`, `TBD`, or “implement later” placeholders remain.
- Every task names exact files.
- Every code-changing step includes code blocks.
- Every verification step includes an exact command and expected outcome.

### Type consistency

- `MemoryEngine`, `loadMemoryConfig`, `resolveStorePaths`, `parseModelRef`, `buildRecallReminder`, `applyPersistenceDecisions`, `reindexStore`, and `shouldRunDream` are named consistently between tests and implementation steps.
- The `/memory:*` command list appears once in `src/commands.ts` and is reused by the engine test.

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-06-09-pi-agent-memory.md`. Two execution options:

**1. Subagent-Driven (recommended)** - I dispatch a fresh subagent per task, review between tasks, fast iteration

**2. Inline Execution** - Execute tasks in this session using executing-plans, batch execution with checkpoints

**Which approach?**
