import { completeSimple, type AssistantMessage, type Model } from "@earendil-works/pi-ai";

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

interface ModelAttempt {
  ref: string;
  isImplicitSessionFallback: boolean;
}

function buildModelAttempts(configuredChain: string[], sessionModelRef?: string): ModelAttempt[] {
  const attempts = configuredChain.map((ref) => ({ ref, isImplicitSessionFallback: false }));
  if (sessionModelRef && !configuredChain.includes(sessionModelRef)) {
    attempts.push({ ref: sessionModelRef, isImplicitSessionFallback: true });
  }
  return attempts;
}

export function buildModelAttemptOrder(configuredChain: string[], sessionModelRef?: string): string[] {
  return buildModelAttempts(configuredChain, sessionModelRef).map((attempt) => attempt.ref);
}

export interface ModelRouterRegistry {
  find(provider: string, modelId: string): Model<any> | undefined;
  getApiKeyAndHeaders(model: Model<any>): Promise<{ ok: true; apiKey?: string; headers?: Record<string, string> } | { ok: false; error: string }>;
}

export async function completeWithFallback<T>(args: {
  action: string;
  configuredChain: string[];
  sessionModelRef?: string;
  runner: (candidate: ParsedModelRef) => Promise<T>;
}): Promise<{ value: T; usedModelRef: string; usedSessionFallback: boolean }> {
  const attempts = buildModelAttempts(args.configuredChain, args.sessionModelRef);
  let lastError: unknown;
  for (const attempt of attempts) {
    const candidate = parseModelRef(attempt.ref);
    if (!candidate) continue;
    try {
      return {
        value: await args.runner(candidate),
        usedModelRef: candidate.raw,
        usedSessionFallback: attempt.isImplicitSessionFallback,
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`All model attempts failed for ${args.action}: ${String(lastError)}`);
}

export async function completeTextWithFallback(args: {
  action: string;
  configuredChain: string[];
  sessionModelRef?: string;
  modelRegistry: ModelRouterRegistry;
  systemPrompt: string;
  userPrompt: string;
  signal?: AbortSignal;
  now?: () => number;
}): Promise<{ text: string; usedModelRef: string; usedSessionFallback: boolean }> {
  const completed = await completeWithFallback<string>({
    action: args.action,
    configuredChain: args.configuredChain,
    sessionModelRef: args.sessionModelRef,
    runner: async (candidate) => {
      const model = args.modelRegistry.find(candidate.provider, candidate.id);
      if (!model) throw new Error(`Model not found: ${candidate.raw}`);
      const auth = await args.modelRegistry.getApiKeyAndHeaders(model);
      if (!auth.ok) throw new Error(auth.error);
      const message = await completeSimple(
        model,
        {
          systemPrompt: args.systemPrompt,
          messages: [
            {
              role: "user",
              content: args.userPrompt,
              timestamp: args.now?.() ?? Date.now(),
            },
          ],
        },
        {
          apiKey: auth.apiKey,
          headers: auth.headers,
          signal: args.signal,
          ...(candidate.thinkingLevel && candidate.thinkingLevel !== "off" ? { reasoning: candidate.thinkingLevel as never } : {}),
        },
      );
      if (message.stopReason === "error" || message.stopReason === "aborted") {
        throw new Error(message.errorMessage ?? `${args.action} stopped: ${message.stopReason}`);
      }
      const text = assistantText(message).trim();
      if (text.length === 0) throw new Error(`${args.action} returned no text`);
      return text;
    },
  });
  return {
    text: completed.value,
    usedModelRef: completed.usedModelRef,
    usedSessionFallback: completed.usedSessionFallback,
  };
}

function assistantText(message: AssistantMessage): string {
  return message.content
    .map((part) => part.type === "text" ? part.text : "")
    .filter(Boolean)
    .join("\n");
}
