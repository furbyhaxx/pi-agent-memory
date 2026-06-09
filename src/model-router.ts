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
