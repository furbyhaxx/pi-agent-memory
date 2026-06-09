import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import { readStoreMetadata } from "../src/store-metadata.ts";
import { runDreamMaintenance, shouldRunDream } from "../src/dream.ts";
import type { ResolvedStorePaths } from "../src/stores.ts";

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

assert.equal(
  shouldRunDream({
    nowMs: Date.parse("2026-06-09T12:00:00Z"),
    lastDreamAtMs: Date.parse("2026-06-08T09:00:00Z"),
    sessionCountSinceLastDream: 2,
    mutationCountSinceLastDream: 15,
    minHoursBetweenRuns: 24,
    minSessions: 3,
    minMutations: 12,
  }),
  false,
);

assert.equal(
  shouldRunDream({
    nowMs: Date.parse("2026-06-09T12:00:00Z"),
    lastDreamAtMs: Date.parse("2026-06-08T09:00:00Z"),
    sessionCountSinceLastDream: 4,
    mutationCountSinceLastDream: 11,
    minHoursBetweenRuns: 24,
    minSessions: 3,
    minMutations: 12,
  }),
  false,
);

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-dream-"));
const backend = createFsMemoryBackend();
const stores: ResolvedStorePaths = {
  personalShared: join(root, "shared", "personal"),
  personalLocal: join(root, "hosts", "host-a", "personal"),
  sharedPortable: false,
};
await backend.writeText(join(stores.personalShared, "a.md"), `---\nname: a\ndescription: Duplicate title\nmetadata: {}\n---\nKeep this one.\n`);
await backend.writeText(join(stores.personalShared, "b.md"), `---\nname: b\ndescription: Duplicate title\nmetadata: {}\n---\nArchive duplicate.\n`);
await backend.writeText(join(stores.personalShared, ".pi-store.json"), JSON.stringify({
  schemaVersion: 1,
  scope: "personal",
  portability: "agent-local",
  lastMaintenanceAt: null,
  lastDreamAt: null,
  sessionCountSinceLastDream: 5,
  mutationCountSinceLastDream: 13,
}));
const deterministicDream = await runDreamMaintenance({
  backend,
  stores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T12:00:00.000Z"),
});
assert.equal(deterministicDream.source, "deterministic");
assert.equal(deterministicDream.results.find((result) => result.storeKey === "personalShared")?.archivedFiles.length, 1);
assert.equal((await readStoreMetadata({ backend, storeDir: stores.personalShared })).metadata?.lastDreamAt, "2026-06-09T12:00:00.000Z");
assert.equal((await readStoreMetadata({ backend, storeDir: stores.personalShared })).metadata?.sessionCountSinceLastDream, 0);
assert.equal((await readStoreMetadata({ backend, storeDir: stores.personalShared })).metadata?.mutationCountSinceLastDream, 0);

const modelStore = join(root, "model", "personal");
const modelStores: ResolvedStorePaths = {
  personalShared: modelStore,
  personalLocal: join(root, "model", "local"),
  sharedPortable: false,
};
await backend.writeText(join(modelStore, "old.md"), `---\nname: old\ndescription: Old memory\nmetadata: {}\n---\nOld body.\n`);
const prompts: string[] = [];
const modelDream = await runDreamMaintenance({
  backend,
  stores: modelStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T13:00:00.000Z"),
  dreamPlanner: async (prompt) => {
    prompts.push(prompt);
    return {
      text: JSON.stringify({
        creates: [{ fileName: "new.md", title: "New memory", description: "New memory", body: "New body.", metadata: { scope: "personal" } }],
        archives: ["old.md"],
      }),
      usedModelRef: "test/model",
      usedSessionFallback: false,
    };
  },
});
assert.equal(modelDream.source, "llm");
assert.equal(modelDream.usedModelRef, "test/model");
assert.equal(prompts[0].includes("Store summaries"), true);
assert.equal(await backend.readText(join(modelStore, "old.md")), null);
assert.equal((await backend.readText(join(modelStore, "new.md")))?.includes("New body."), true);
assert.equal((await backend.readText(join(modelStore, "MEMORY.md")))?.includes("new.md"), true);

const fallbackDream = await runDreamMaintenance({
  backend,
  stores: modelStores,
  hostId: "host-a",
  now: () => Date.parse("2026-06-09T14:00:00.000Z"),
  dreamPlanner: async () => {
    throw new Error("planner unavailable");
  },
});
assert.equal(fallbackDream.source, "deterministic-fallback");
assert.equal(fallbackDream.warnings.some((warning) => warning.includes("planner unavailable")), true);

console.log("dream tests passed");
