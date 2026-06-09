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
