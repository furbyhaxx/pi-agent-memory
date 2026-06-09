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
