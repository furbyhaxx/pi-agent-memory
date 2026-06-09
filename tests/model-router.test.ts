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
