export interface RecallEntry {
  storeKind: "shared" | "host-local";
  title: string;
  fileName: string;
  hook: string;
  description: string;
  body: string;
}

export interface RecallDebugSnapshot {
  prompt: string;
  shortlist: Array<{ fileName: string; score: number }>;
  selected: string[];
  reminder: string;
}

export function scoreRecallCandidate(entry: RecallEntry, prompt: string): number {
  const haystack = `${entry.title} ${entry.hook} ${entry.description} ${entry.body}`.toLowerCase();
  return prompt
    .toLowerCase()
    .split(/\W+/)
    .filter((token) => token.length >= 2)
    .reduce((score, token) => score + (haystack.includes(token) ? (entry.storeKind === "shared" ? 2 : 1) : 0), 0);
}

export async function buildRecallReminder(args: {
  userPrompt: string;
  entries: RecallEntry[];
  maxCandidates: number;
  maxInjected: number;
  selectionRunner?: (candidates: RecallEntry[]) => Promise<string[]>;
  synthesisRunner?: (selected: RecallEntry[]) => Promise<string>;
}): Promise<{ reminder: string; selected: RecallEntry[]; debug: RecallDebugSnapshot }> {
  const shortlist = [...args.entries]
    .map((entry) => ({ entry, score: scoreRecallCandidate(entry, args.userPrompt) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, args.maxCandidates);

  const selection = args.selectionRunner
    ? new Set(await args.selectionRunner(shortlist.map((item) => item.entry)))
    : undefined;

  const selected = shortlist
    .map((item) => item.entry)
    .filter((entry) => !selection || selection.has(entry.fileName))
    .slice(0, args.maxInjected);

  const reminder = args.synthesisRunner
    ? await args.synthesisRunner(selected)
    : renderDeterministicReminder(selected);

  return {
    reminder,
    selected,
    debug: {
      prompt: args.userPrompt,
      shortlist: shortlist.map((item) => ({ fileName: item.entry.fileName, score: item.score })),
      selected: selected.map((entry) => entry.fileName),
      reminder,
    },
  };
}

function renderDeterministicReminder(entries: RecallEntry[]): string {
  const shared = entries.filter((entry) => entry.storeKind === "shared");
  const local = entries.filter((entry) => entry.storeKind === "host-local");
  const lines: string[] = [];
  if (shared.length > 0) {
    lines.push("Shared memory:");
    for (const entry of shared) lines.push(`- ${entry.description}: ${entry.body}`);
  }
  if (local.length > 0) {
    lines.push("Host-local memory:");
    for (const entry of local) lines.push(`- ${entry.description}: ${entry.body}`);
  }
  return lines.join("\n");
}
