export interface RecallIndexEntry {
  storeKind: "shared" | "host-local";
  title: string;
  fileName: string;
  hook: string;
}

export interface RecallEntry extends RecallIndexEntry {
  description: string;
  body: string;
}

export interface RecallDebugSnapshot {
  prompt: string;
  shortlist: Array<{ fileName: string; score: number }>;
  selected: string[];
  reminder: string;
}

export interface RecallSelection<T extends RecallIndexEntry> {
  shortlist: Array<{ entry: T; fileName: string; score: number }>;
  selected: T[];
}

type ScorableRecallEntry = RecallIndexEntry & Partial<Pick<RecallEntry, "description" | "body">>;

export function scoreRecallCandidate(entry: ScorableRecallEntry, prompt: string): number {
  const haystack = `${entry.title} ${entry.hook} ${entry.description ?? ""} ${entry.body ?? ""}`.toLowerCase();
  return prompt
    .toLowerCase()
    .split(/\W+/)
    .filter((token) => token.length >= 2)
    .reduce((score, token) => score + (haystack.includes(token) ? (entry.storeKind === "shared" ? 2 : 1) : 0), 0);
}

export async function selectRecallCandidates<T extends RecallIndexEntry>(args: {
  userPrompt: string;
  entries: T[];
  maxCandidates: number;
  maxInjected: number;
  selectionRunner?: (candidates: T[]) => Promise<string[]>;
}): Promise<RecallSelection<T>> {
  const shortlist = [...args.entries]
    .map((entry) => ({ entry, fileName: entry.fileName, score: scoreRecallCandidate(entry, args.userPrompt) }))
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

  return { shortlist, selected };
}

export async function buildRecallReminder(args: {
  userPrompt: string;
  entries: RecallEntry[];
  maxCandidates: number;
  maxInjected: number;
  maxReminderChars?: number;
  selectionRunner?: (candidates: RecallEntry[]) => Promise<string[]>;
  synthesisRunner?: (selected: RecallEntry[]) => Promise<string>;
}): Promise<{ reminder: string; selected: RecallEntry[]; debug: RecallDebugSnapshot }> {
  const selection = await selectRecallCandidates({
    userPrompt: args.userPrompt,
    entries: args.entries,
    maxCandidates: args.maxCandidates,
    maxInjected: args.maxInjected,
    selectionRunner: args.selectionRunner,
  });
  const reminder = enforceMaxReminderChars(
    args.synthesisRunner ? await args.synthesisRunner(selection.selected) : renderDeterministicReminder(selection.selected),
    args.maxReminderChars,
  );

  return {
    reminder,
    selected: selection.selected,
    debug: buildRecallDebugSnapshot({
      userPrompt: args.userPrompt,
      shortlist: selection.shortlist,
      selected: selection.selected,
      reminder,
    }),
  };
}

export function renderRecallReminder(entries: RecallEntry[], maxReminderChars?: number): string {
  return enforceMaxReminderChars(renderDeterministicReminder(entries), maxReminderChars);
}

export function buildRecallDebugSnapshot(args: {
  userPrompt: string;
  shortlist: Array<{ fileName: string; score: number }>;
  selected: RecallIndexEntry[];
  reminder: string;
}): RecallDebugSnapshot {
  return {
    prompt: args.userPrompt,
    shortlist: args.shortlist.map((item) => ({ fileName: item.fileName, score: item.score })),
    selected: args.selected.map((entry) => entry.fileName),
    reminder: args.reminder,
  };
}

export function enforceMaxReminderChars(reminder: string, maxReminderChars?: number): string {
  if (maxReminderChars === undefined) return reminder;
  if (!Number.isFinite(maxReminderChars) || maxReminderChars <= 0) return "";
  return reminder.length > maxReminderChars ? reminder.slice(0, maxReminderChars) : reminder;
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
