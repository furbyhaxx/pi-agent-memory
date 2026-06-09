import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMemoryBackend } from "../src/backend.ts";
import { renderMemorySearchReport, searchMemoryStores } from "../src/search.ts";
import type { ResolvedStorePaths } from "../src/stores.ts";

const root = mkdtempSync(join(tmpdir(), "pi-agent-memory-search-"));
const backend = createFsMemoryBackend();
const stores: ResolvedStorePaths = {
  personalShared: join(root, "shared", "personal"),
  personalLocal: join(root, "hosts", "host-a", "personal"),
  projectShared: join(root, "shared", "projects", "project-a"),
  projectLocal: join(root, "hosts", "host-a", "projects", "project-a"),
  sharedPortable: true,
};

await backend.writeText(
  join(stores.personalShared, "MEMORY.md"),
  [
    "- [Short commits](short-commits.md) — keep commit messages concise",
    "- [Local API](local-api.md) — development service details",
    "malformed index line",
  ].join("\n"),
);
await backend.writeText(
  join(stores.personalShared, "short-commits.md"),
  `---\nname: short-commits\ndescription: Short commits\nmetadata:\n  type: preference\n---\nKeep commit messages concise and concrete.`,
);
await backend.writeText(
  join(stores.personalShared, "local-api.md"),
  `---\nname: local-api\ndescription: Local API\nmetadata: {}\n---\nThe development API listens on localhost:4010.`,
);
await backend.writeText(
  join(stores.projectLocal!, "project-note.md"),
  `---\nname: project-note\ndescription: Project deploy note\nmetadata: {}\n---\nDeploy with the blue pipeline.`,
);

const bodyResults = await searchMemoryStores({ backend, stores, query: "localhost" });
assert.deepEqual(bodyResults.hits.map((hit) => `${hit.storeKey}/${hit.fileName}`), ["personalShared/local-api.md"]);
assert.deepEqual(bodyResults.hits[0].matchedIn, ["body"]);
assert.equal(bodyResults.warnings.length, 1);
assert.equal(bodyResults.warnings[0].includes("malformed index line"), true);

const indexResults = await searchMemoryStores({ backend, stores, query: "short commits" });
assert.deepEqual(indexResults.hits.map((hit) => `${hit.storeKey}/${hit.fileName}`), ["personalShared/short-commits.md"]);
assert.equal(indexResults.hits[0].matchedIn.includes("index"), true);
assert.equal(indexResults.hits[0].matchedIn.includes("body"), true);

const bodyOnlyUnindexed = await searchMemoryStores({ backend, stores, query: "blue pipeline" });
assert.deepEqual(bodyOnlyUnindexed.hits.map((hit) => `${hit.storeKey}/${hit.fileName}`), ["projectLocal/project-note.md"]);

const degradedSearch = await searchMemoryStores({
  backend: {
    ...backend,
    async readText(path) {
      if (path.startsWith(stores.personalShared)) throw new Error("shared unavailable");
      return backend.readText(path);
    },
    async listMarkdownFiles(path) {
      if (path.startsWith(stores.personalShared)) throw new Error("shared unavailable");
      return backend.listMarkdownFiles(path);
    },
  },
  stores,
  query: "blue pipeline",
});
assert.deepEqual(degradedSearch.hits.map((hit) => `${hit.storeKey}/${hit.fileName}`), ["projectLocal/project-note.md"]);
assert.equal(degradedSearch.warnings.some((warning) => warning.includes("personalShared: failed to search store")), true);

const report = renderMemorySearchReport({ query: "localhost", result: bodyResults });
assert.equal(report.includes("pi-agent-memory search"), true);
assert.equal(report.includes("personalShared/local-api.md"), true);
assert.equal(report.includes("localhost:4010"), true);

console.log("search tests passed");
