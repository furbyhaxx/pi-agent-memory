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
