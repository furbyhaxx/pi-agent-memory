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

assert.deepEqual(parseModelRef("openrouter/openai/gpt-4o-mini:high"), {
  provider: "openrouter",
  id: "openai/gpt-4o-mini",
  thinkingLevel: "high",
  raw: "openrouter/openai/gpt-4o-mini:high",
});

assert.deepEqual(parseModelRef("openrouter/meta-llama/llama-3.1-8b-instruct:free"), {
  provider: "openrouter",
  id: "meta-llama/llama-3.1-8b-instruct:free",
  thinkingLevel: undefined,
  raw: "openrouter/meta-llama/llama-3.1-8b-instruct:free",
});

assert.deepEqual(parseModelRef("custom/provider-model:nonthinking:low"), {
  provider: "custom",
  id: "provider-model:nonthinking",
  thinkingLevel: "low",
  raw: "custom/provider-model:nonthinking:low",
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

const fallbackAttempts: string[] = [];
const fallbackOutcome = await completeWithFallback({
  action: "dream",
  configuredChain: ["google/gemini-2.5-flash", "anthropic/claude-sonnet-4.5:high"],
  sessionModelRef: "openai/gpt-5-mini:low",
  runner: async (candidate) => {
    fallbackAttempts.push(candidate.raw);
    if (candidate.provider !== "openai") {
      throw new Error(`${candidate.provider} unavailable`);
    }
    return { used: candidate.raw };
  },
});

assert.deepEqual(fallbackAttempts, [
  "google/gemini-2.5-flash",
  "anthropic/claude-sonnet-4.5:high",
  "openai/gpt-5-mini:low",
]);
assert.deepEqual(fallbackOutcome, {
  value: { used: "openai/gpt-5-mini:low" },
  usedModelRef: "openai/gpt-5-mini:low",
  usedSessionFallback: true,
});

const configuredSessionAttempts: string[] = [];
const configuredSessionOutcome = await completeWithFallback({
  action: "dream",
  configuredChain: ["google/gemini-2.5-flash", "openai/gpt-5-mini:low"],
  sessionModelRef: "openai/gpt-5-mini:low",
  runner: async (candidate) => {
    configuredSessionAttempts.push(candidate.raw);
    if (candidate.provider === "google") {
      throw new Error("google unavailable");
    }
    return { used: candidate.raw };
  },
});

assert.deepEqual(configuredSessionAttempts, [
  "google/gemini-2.5-flash",
  "openai/gpt-5-mini:low",
]);
assert.deepEqual(configuredSessionOutcome, {
  value: { used: "openai/gpt-5-mini:low" },
  usedModelRef: "openai/gpt-5-mini:low",
  usedSessionFallback: false,
});

console.log("model-router tests passed");
