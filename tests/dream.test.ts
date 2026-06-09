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

console.log("dream tests passed");
