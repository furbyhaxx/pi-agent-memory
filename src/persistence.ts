import { createHash } from "node:crypto";
import { join, posix, win32 } from "node:path";
import { completeSimple, type AssistantMessage, type Model } from "@earendil-works/pi-ai";
import type { MemoryBackend } from "./backend.ts";
import type { MemoryStoreKey } from "./engine.ts";
import { parseMemoryIndexWithWarnings, renderMemoryFile, renderMemoryIndex, type MemoryRecord } from "./memory-files.ts";
import { completeTextWithFallback, completeWithFallback } from "./model-router.ts";
import { incrementStoreMutationCount, type StoreMetadataContext } from "./store-metadata.ts";
import { withStoreMutationLock } from "./store-lock.ts";
import type { ResolvedStorePaths } from "./stores.ts";

export interface PersistenceCandidate {
  fileName: string;
  title: string;
  description: string;
  body: string;
  metadata: Record<string, string>;
  confidence: number;
}

export interface MemorySafetyCandidate {
  title: string;
  description: string;
  body: string;
  metadata: Record<string, string>;
}

export type PersistenceExtractionSource = "deterministic" | "llm" | "deterministic-fallback";

export interface PersistenceExtractionResult {
  candidates: PersistenceCandidate[];
  source: PersistenceExtractionSource;
  warnings: string[];
  usedModelRef?: string;
  usedSessionFallback?: boolean;
}

export interface StorePersistenceSummary {
  created: number;
  updated: number;
  skipped: number;
  warnings?: string[];
  mergeDecisionCount?: number;
  mergeDecisionUsedModelRef?: string;
  mergeDecisionUsedSessionFallback?: boolean;
}

export interface PersistenceOutcome extends StorePersistenceSummary {
  source: PersistenceExtractionSource;
  candidateCount: number;
  warnings: string[];
  perStore: Partial<Record<MemoryStoreKey, StorePersistenceSummary>>;
  usedModelRef?: string;
  usedSessionFallback?: boolean;
  mergeDecisionCount?: number;
  mergeDecisionUsedModelRef?: string;
  mergeDecisionUsedSessionFallback?: boolean;
}

export interface SaveExtractionRunnerResult {
  text: string;
  usedModelRef?: string;
  usedSessionFallback?: boolean;
}

export type SaveExtractionRunner = (prompt: string) => Promise<string | SaveExtractionRunnerResult>;

export interface MergeDecisionRunnerResult {
  text: string;
  usedModelRef?: string;
  usedSessionFallback?: boolean;
}

export type MergeDecisionRunner = (prompt: string) => Promise<string | MergeDecisionRunnerResult>;

interface PersistenceModelRegistry {
  find(provider: string, modelId: string): Model<any> | undefined;
  getApiKeyAndHeaders(model: Model<any>): Promise<{ ok: true; apiKey?: string; headers?: Record<string, string> } | { ok: false; error: string }>;
}

const SAVE_EXTRACTION_SYSTEM_PROMPT = [
  "Extract durable memory candidates from the current Pi agent exchange.",
  "Return strict JSON only: {\"candidates\":[{\"title\":string,\"description\":string,\"body\":string,\"metadata\":object,\"confidence\":number}]}",
  "Only include stable preferences, explicit instructions, durable decisions, or external references.",
  "Do not include secrets, credentials, one-off transient tasks, or low-confidence guesses.",
  "Use metadata.scope as \"personal\" or \"project\" and metadata.type as user, feedback, project, or reference."
].join("\n");

const HOST_LOCAL_PATTERNS = [
  /\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0|::1)\b/i,
  /\/Users\//i,
  /\b[A-Z]:\\/i,
  /(?:^|[\s"'`(=])(?:~\/|\/(?:home|root|etc|var|tmp|opt|srv|usr\/local|mnt|media|run|dev|proc|sys)(?:\/|\b))/i,
  /\b(?:ssh|scp|sftp):\/\/(?:[^@\s]+@)?[a-z0-9._-]+/i,
  /\bssh\s+(?:[^\s]+\s+)*(?:[^@\s]+@)?[a-z0-9._-]+(?::|\b)/i,
  /\b[a-z0-9._-]+@[a-z0-9._-]+:(?:\/|~\/|[a-z0-9._-])/i,
  /\b(?:unix|socket):\/\/?\/|(?:^|[\s"'`(=])\/(?:var\/run|run|tmp)\/[^\s]+\.sock\b|\b[a-z0-9._-]+\.sock\b/i,
  /\b(?:hostname|host|machine|workstation|laptop|server|node)\s*(?:is|=|:|named|called)\s*[a-z0-9][a-z0-9.-]*\b/i,
  /\b[a-z0-9][a-z0-9-]*\.(?:local|lan|home|internal)\b/i,
];

export function shouldUseHostLocalStore(text: string): boolean {
  return HOST_LOCAL_PATTERNS.some((pattern) => pattern.test(text));
}

export function exchangeTextFromMessages(messages: readonly unknown[]): string {
  return messages
    .map((message) => messageText(message))
    .filter((text) => text.trim().length > 0)
    .join("\n\n");
}

export async function extractPersistenceCandidates(args: {
  exchangeText?: string;
  messages?: readonly unknown[];
  llmExtractor?: SaveExtractionRunner;
}): Promise<PersistenceExtractionResult> {
  const exchangeText = (args.exchangeText ?? (args.messages ? exchangeTextFromMessages(args.messages) : "")).trim();
  const deterministicText = (args.exchangeText !== undefined
    ? userAuthoredTextFromExchangeText(args.exchangeText)
    : args.messages
      ? userAuthoredTextFromMessages(args.messages)
      : "").trim();
  if (exchangeText.length === 0 && deterministicText.length === 0) {
    return { candidates: [], source: "deterministic", warnings: [] };
  }

  if (args.llmExtractor && exchangeText.length > 0) {
    try {
      const result = normalizeSaveExtractionRunnerResult(await args.llmExtractor(buildSaveExtractionPrompt(sanitizeExchangeTextForSaveExtractionModel(exchangeText))));
      const candidates = parseLlmCandidates(result.text);
      return {
        candidates,
        source: "llm",
        warnings: [],
        usedModelRef: result.usedModelRef,
        usedSessionFallback: result.usedSessionFallback,
      };
    } catch (error) {
      return {
        candidates: deterministicPersistenceCandidates(deterministicText),
        source: "deterministic-fallback",
        warnings: [`saveExtraction model extraction failed; used deterministic fallback: ${error instanceof Error ? error.message : String(error)}`],
      };
    }
  }

  return { candidates: deterministicPersistenceCandidates(deterministicText), source: "deterministic", warnings: [] };
}

export async function runSaveExtractionWithModelRouter(args: {
  exchangeText: string;
  configuredChain: string[];
  sessionModelRef?: string;
  modelRegistry: PersistenceModelRegistry;
  signal?: AbortSignal;
  now?: () => number;
}): Promise<{ text: string; usedModelRef: string; usedSessionFallback: boolean }> {
  const completed = await completeWithFallback<string>({
    action: "saveExtraction",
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
          systemPrompt: SAVE_EXTRACTION_SYSTEM_PROMPT,
          messages: [
            {
              role: "user",
              content: buildSaveExtractionPrompt(sanitizeExchangeTextForSaveExtractionModel(args.exchangeText)),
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
        throw new Error(message.errorMessage ?? `saveExtraction stopped: ${message.stopReason}`);
      }
      const text = assistantText(message).trim();
      if (text.length === 0) throw new Error("saveExtraction returned no text");
      return text;
    },
  });
  return {
    text: completed.value,
    usedModelRef: completed.usedModelRef,
    usedSessionFallback: completed.usedSessionFallback,
  };
}

export async function runMergeDecisionWithModelRouter(args: {
  prompt: string;
  configuredChain: string[];
  sessionModelRef?: string;
  modelRegistry: PersistenceModelRegistry;
  signal?: AbortSignal;
  now?: () => number;
}): Promise<MergeDecisionRunnerResult> {
  return completeTextWithFallback({
    action: "mergeDecision",
    configuredChain: args.configuredChain,
    sessionModelRef: args.sessionModelRef,
    modelRegistry: args.modelRegistry,
    systemPrompt: [
      "Resolve a pi-agent-memory persistence conflict.",
      "Return strict JSON only: {\"action\":\"replace\"|\"merge\"|\"skip\",\"title\"?:string,\"description\"?:string,\"body\"?:string,\"metadata\"?:object}.",
      "Use replace for a better current candidate, merge for compatible durable facts, and skip for stale/duplicative/unsafe candidates.",
    ].join("\n"),
    userPrompt: args.prompt,
    signal: args.signal,
    now: args.now,
  });
}

export async function persistExchangeMemories(args: {
  backend: MemoryBackend;
  stores: ResolvedStorePaths;
  hostId: string;
  projectId?: string;
  archiveStamp: string;
  exchangeText?: string;
  messages?: readonly unknown[];
  llmExtractor?: SaveExtractionRunner;
  mergeDecisionRunner?: MergeDecisionRunner;
}): Promise<PersistenceOutcome> {
  const extraction = await extractPersistenceCandidates({
    exchangeText: args.exchangeText,
    messages: args.messages,
    llmExtractor: args.llmExtractor,
  });
  const routed = routePersistenceCandidates({ candidates: extraction.candidates, stores: args.stores });
  const perStore: Partial<Record<MemoryStoreKey, StorePersistenceSummary>> = {};
  const warnings = [...extraction.warnings, ...routed.warnings];
  let created = 0;
  let updated = 0;
  let skipped = routed.skipped;
  let mergeDecisionCount = 0;
  let mergeDecisionUsedModelRef: string | undefined;
  let mergeDecisionUsedSessionFallback: boolean | undefined;

  for (const [storeKey, route] of Object.entries(routed.routes) as Array<[MemoryStoreKey, { storeDir: string; candidates: PersistenceCandidate[] }]>) {
    if (route.candidates.length === 0) continue;
    let result: StorePersistenceSummary;
    try {
      result = await applyPersistenceDecisions({
        backend: args.backend,
        storeDir: route.storeDir,
        archiveStamp: args.archiveStamp,
        candidates: route.candidates,
        mergeDecisionRunner: args.mergeDecisionRunner,
      });
    } catch (error) {
      result = { created: 0, updated: 0, skipped: route.candidates.length, warnings: [`store persistence failed: ${error instanceof Error ? error.message : String(error)}`] };
    }
    perStore[storeKey] = result;
    created += result.created;
    updated += result.updated;
    skipped += result.skipped;
    mergeDecisionCount += result.mergeDecisionCount ?? 0;
    mergeDecisionUsedModelRef ??= result.mergeDecisionUsedModelRef;
    mergeDecisionUsedSessionFallback ??= result.mergeDecisionUsedSessionFallback;
    warnings.push(...(result.warnings ?? []).map((warning) => `${storeKey}/${warning}`));

    const mutationCount = result.created + result.updated;
    if (mutationCount > 0) {
      try {
        const metadata = await incrementStoreMutationCount({
          backend: args.backend,
          storeDir: route.storeDir,
          context: storeMetadataContext({ storeKey, hostId: args.hostId, projectId: args.projectId, stores: args.stores }),
          amount: mutationCount,
        });
        warnings.push(...metadata.warnings.map((warning) => `${storeKey}/${warning}`));
      } catch (error) {
        warnings.push(`${storeKey}/failed to update mutation metadata: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  return {
    source: extraction.source,
    candidateCount: extraction.candidates.length,
    created,
    updated,
    skipped,
    warnings,
    perStore,
    usedModelRef: extraction.usedModelRef,
    usedSessionFallback: extraction.usedSessionFallback,
    mergeDecisionCount,
    mergeDecisionUsedModelRef,
    mergeDecisionUsedSessionFallback,
  };
}

export async function applyPersistenceDecisions(args: {
  backend: MemoryBackend;
  storeDir: string;
  archiveStamp: string;
  candidates: PersistenceCandidate[];
  mergeDecisionRunner?: MergeDecisionRunner;
}): Promise<StorePersistenceSummary> {
  return withStoreMutationLock(args.storeDir, () => applyPersistenceDecisionsUnlocked(args));
}

async function applyPersistenceDecisionsUnlocked(args: {
  backend: MemoryBackend;
  storeDir: string;
  archiveStamp: string;
  candidates: PersistenceCandidate[];
  mergeDecisionRunner?: MergeDecisionRunner;
}): Promise<StorePersistenceSummary> {
  let created = 0;
  let updated = 0;
  let skipped = 0;
  let mergeDecisionCount = 0;
  let mergeDecisionUsedModelRef: string | undefined;
  let mergeDecisionUsedSessionFallback: boolean | undefined;
  const warnings: string[] = [];

  const indexPath = join(args.storeDir, "MEMORY.md");
  let existingIndex: string | null;
  try {
    existingIndex = await args.backend.readText(indexPath);
  } catch (error) {
    return {
      created: 0,
      updated: 0,
      skipped: args.candidates.length,
      warnings: [`MEMORY.md: failed to read active index; skipped store persistence: ${error instanceof Error ? error.message : String(error)}`],
      mergeDecisionCount,
      mergeDecisionUsedModelRef,
      mergeDecisionUsedSessionFallback,
    };
  }
  const parsedIndex = existingIndex ? parseMemoryIndexWithWarnings(existingIndex) : { entries: [], warnings: [] };
  warnings.push(...parsedIndex.warnings.map((warning) => `MEMORY.md:${warning.lineNumber}: ${warning.reason}: ${warning.line}`));
  const byFile = new Map(parsedIndex.entries.map((entry) => [entry.fileName, entry]));
  const byTitle = new Map(parsedIndex.entries.map((entry) => [entry.title, entry]));

  for (const originalCandidate of args.candidates) {
    let candidate = normalizeCandidateMetadata(originalCandidate);
    try {
      if (candidate.confidence < 0.8 || candidateLooksSecret(candidate)) {
        skipped++;
        continue;
      }

      assertSafeCandidateFileName(candidate.fileName);

      const memoryPath = join(args.storeDir, candidate.fileName);
      let existing: string | null;
      try {
        existing = await args.backend.readText(memoryPath);
      } catch (error) {
        warnings.push(`${candidate.fileName}: failed to read existing memory; skipped candidate: ${error instanceof Error ? error.message : String(error)}`);
        skipped++;
        continue;
      }
      const superseded = byTitle.get(candidate.title);
      const supersededText = superseded && superseded.fileName !== candidate.fileName
        ? await readOptionalText(args.backend, join(args.storeDir, superseded.fileName))
        : null;

      const titleConflict = superseded && superseded.fileName !== candidate.fileName ? superseded : undefined;
      if (!args.mergeDecisionRunner && (existing !== null || titleConflict)) {
        warnings.push(deterministicConflictWarning({ candidate, existing, titleConflict }));
        skipped++;
        continue;
      }

      if (args.mergeDecisionRunner && (existing !== null || supersededText !== null)) {
        mergeDecisionCount++;
        try {
          const decisionResult = normalizeMergeDecisionRunnerResult(await args.mergeDecisionRunner(buildMergeDecisionPrompt({ candidate, existing, supersededFileName: superseded?.fileName, supersededText })));
          mergeDecisionUsedModelRef ??= decisionResult.usedModelRef;
          mergeDecisionUsedSessionFallback ??= decisionResult.usedSessionFallback;
          const decision = parseMergeDecision(decisionResult.text);
          if (decision.action === "skip") {
            skipped++;
            continue;
          }
          if (decision.action === "merge" || decision.action === "replace") {
            candidate = normalizeCandidateMetadata({
              ...candidate,
              title: decision.title || candidate.title,
              description: decision.description || candidate.description,
              body: decision.body || candidate.body,
              metadata: { ...candidate.metadata, ...(decision.metadata ?? {}) },
            });
            if (candidateLooksSecret(candidate)) {
              skipped++;
              continue;
            }
          }
        } catch (error) {
          warnings.push(`mergeDecision failed; used replace fallback: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      const metadata: Record<string, string> = { ...candidate.metadata, title: candidate.title };
      if (!Object.hasOwn(metadata, "portability")) {
        metadata.portability = shouldUseHostLocalCandidate(candidate) ? "host-local" : "shared";
      }

      const record: MemoryRecord = {
        name: candidate.fileName.replace(/\.md$/, ""),
        description: candidate.description,
        metadata,
        body: candidate.body,
      };

      const previousSameFileTitle = byFile.get(candidate.fileName)?.title;
      try {
        await args.backend.writeText(memoryPath, renderMemoryFile(record));
      } catch (error) {
        warnings.push(`${candidate.fileName}: failed to write memory; skipped candidate: ${error instanceof Error ? error.message : String(error)}`);
        skipped++;
        continue;
      }

      const indexEntry = {
        title: candidate.title,
        fileName: candidate.fileName,
        hook: candidate.description,
      };
      if (previousSameFileTitle && previousSameFileTitle !== candidate.title) {
        deleteTitleMappingForFile(byTitle, previousSameFileTitle, candidate.fileName);
      }
      byFile.set(candidate.fileName, indexEntry);
      byTitle.set(candidate.title, indexEntry);

      if (superseded && superseded.fileName !== candidate.fileName) {
        try {
          const archived = await archiveSupersededMemory({
            backend: args.backend,
            storeDir: args.storeDir,
            fileName: superseded.fileName,
            archiveStamp: args.archiveStamp,
          });
          if (!archived.ok) warnings.push(`${superseded.fileName}: superseded memory file is missing; removed stale MEMORY.md entry`);
          byFile.delete(superseded.fileName);
          deleteTitleMappingForFile(byTitle, superseded.title, superseded.fileName);
        } catch (error) {
          warnings.push(`${superseded.fileName}: failed to archive superseded memory after writing ${candidate.fileName}; both memories remain active: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      if (existing !== null) updated++;
      else created++;
    } catch (error) {
      warnings.push(`${candidate.fileName || candidate.title || "candidate"}: skipped candidate after persistence error: ${error instanceof Error ? error.message : String(error)}`);
      skipped++;
    }
  }

  if (created + updated > 0 || existingIndex !== null) {
    const renderedIndex = renderMemoryIndex([...byFile.values()].sort((a, b) => a.fileName.localeCompare(b.fileName)));
    try {
      await args.backend.writeText(indexPath, renderedIndex);
    } catch (error) {
      warnings.push(`MEMORY.md: failed to write active index after ${created + updated} successful memory write${created + updated === 1 ? "" : "s"}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { created, updated, skipped, warnings, mergeDecisionCount, mergeDecisionUsedModelRef, mergeDecisionUsedSessionFallback };
}

function deterministicPersistenceCandidates(exchangeText: string): PersistenceCandidate[] {
  const candidates: PersistenceCandidate[] = [];
  const seen = new Set<string>();
  for (const line of splitSignalLines(exchangeText)) {
    collectRememberSignals(line, candidates);
    collectPreferenceSignals(line, candidates);
    collectInstructionSignals(line, candidates);
    collectDecisionSignals(line, candidates);
    collectUrlSignals(line, candidates);
  }

  return candidates.filter((candidate) => {
    const key = `${candidate.metadata.type}:${candidate.metadata.scope}:${candidate.body.toLowerCase().replace(/\s+/g, " ").trim()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function collectRememberSignals(line: string, candidates: PersistenceCandidate[]): void {
  for (const match of line.matchAll(/\bremember\s+that\s+([^\n.!?]+[.!?]?)/gi)) {
    const fact = cleanStatement(match[1]);
    if (!fact) continue;
    pushCandidate(candidates, {
      title: titleFromStatement(fact),
      description: fact,
      body: fact,
      type: "instruction",
      scope: inferScope(fact, "personal"),
      confidence: 0.9,
      signal: "remember-that",
    });
  }
}

function collectPreferenceSignals(line: string, candidates: PersistenceCandidate[]): void {
  for (const match of line.matchAll(/\bI\s+prefer\s+([^\n.!?]+[.!?]?)/gi)) {
    const preference = cleanStatement(`Prefer ${match[1]}`);
    if (!preference) continue;
    pushCandidate(candidates, {
      title: `Preference: ${titleFromStatement(preference.replace(/^Prefer\s+/i, ""))}`,
      description: preference,
      body: preference,
      type: "preference",
      scope: inferScope(preference, "personal"),
      confidence: 0.92,
      signal: "i-prefer",
    });
  }
}

function collectInstructionSignals(line: string, candidates: PersistenceCandidate[]): void {
  for (const match of line.matchAll(/\b(always|never)\s+use\s+([^\n.!?]+[.!?]?)/gi)) {
    const instruction = cleanStatement(`${capitalize(match[1])} use ${match[2]}`);
    if (!instruction) continue;
    pushCandidate(candidates, {
      title: titleFromStatement(instruction),
      description: instruction,
      body: instruction,
      type: "instruction",
      scope: inferScope(instruction, "personal"),
      confidence: 0.92,
      signal: `${match[1].toLowerCase()}-use`,
    });
  }
}

function collectDecisionSignals(line: string, candidates: PersistenceCandidate[]): void {
  const patterns = [
    /\bwe\s+decided\s+(?:that\s+|to\s+)?([^\n.!?]+[.!?]?)/gi,
    /\bwe(?:'re|\s+are)\s+using\s+([^\n.!?]+[.!?]?)/gi,
    /\bdecision\s*:\s*([^\n.!?]+[.!?]?)/gi,
  ];
  for (const pattern of patterns) {
    for (const match of line.matchAll(pattern)) {
      const decision = cleanStatement(match[1]);
      if (!decision) continue;
      pushCandidate(candidates, {
        title: `Decision: ${titleFromStatement(decision)}`,
        description: decision,
        body: decision,
        type: "decision",
        scope: inferScope(decision, "project"),
        confidence: 0.9,
        signal: "decision",
      });
    }
  }
}

function collectUrlSignals(line: string, candidates: PersistenceCandidate[]): void {
  for (const match of line.matchAll(/https?:\/\/[^\s)\]}>"]+/gi)) {
    const url = match[0].replace(/[.,;:!?]+$/, "");
    const context = cleanStatement(line.replace(/\s+/g, " "));
    pushCandidate(candidates, {
      title: `External reference: ${urlTitle(url)}`,
      description: context || `External reference ${url}`,
      body: context || `External reference: ${url}`,
      type: "reference",
      scope: inferScope(context, "personal"),
      confidence: 0.88,
      signal: "url",
    });
  }
}

function pushCandidate(
  candidates: PersistenceCandidate[],
  input: { title: string; description: string; body: string; type: string; scope: "personal" | "project"; confidence: number; signal: string },
): void {
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title || !body) return;
  candidates.push({
    fileName: safeMemoryFileName(title),
    title,
    description: truncate(input.description.trim(), 160),
    body,
    metadata: {
      type: normalizeMetadataType(input.type),
      scope: input.scope,
      signal: input.signal,
      portability: shouldUseHostLocalStore(body) ? "host-local" : "shared",
    },
    confidence: input.confidence,
  });
}

function routePersistenceCandidates(args: {
  candidates: PersistenceCandidate[];
  stores: ResolvedStorePaths;
}): { routes: Partial<Record<MemoryStoreKey, { storeDir: string; candidates: PersistenceCandidate[] }>>; skipped: number; warnings: string[] } {
  const routes: Partial<Record<MemoryStoreKey, { storeDir: string; candidates: PersistenceCandidate[] }>> = {
    personalShared: { storeDir: args.stores.personalShared, candidates: [] },
    personalLocal: { storeDir: args.stores.personalLocal, candidates: [] },
    ...(args.stores.projectShared ? { projectShared: { storeDir: args.stores.projectShared, candidates: [] } } : {}),
    ...(args.stores.projectLocal ? { projectLocal: { storeDir: args.stores.projectLocal, candidates: [] } } : {}),
  };
  const warnings: string[] = [];
  let skipped = 0;

  for (const candidate of args.candidates) {
    const candidateScope = candidate.metadata.scope === "project" ? "project" : "personal";
    const wantsLocal = candidate.metadata.portability === "host-local" || shouldUseHostLocalCandidate(candidate);
    if (candidateScope === "project" && !args.stores.projectShared && !args.stores.projectLocal) {
      skipped++;
      warnings.push(`${candidate.title}: skipped project-scoped memory because project stores are unavailable`);
      continue;
    }

    const storeKey: MemoryStoreKey = candidateScope === "project"
      ? (wantsLocal && args.stores.projectLocal ? "projectLocal" : "projectShared")
      : (wantsLocal ? "personalLocal" : "personalShared");
    const route = routes[storeKey];
    if (!route) {
      skipped++;
      warnings.push(`${candidate.title}: skipped memory because ${storeKey} is unavailable`);
      continue;
    }
    const scope = storeKey.startsWith("project") ? "project" : "personal";
    const portability = storeKey.endsWith("Local") ? "host-local" : "shared";
    route.candidates.push({
      ...candidate,
      metadata: {
        ...candidate.metadata,
        scope,
        portability,
      },
    });
  }

  return { routes, skipped, warnings };
}

function storeMetadataContext(args: {
  storeKey: MemoryStoreKey;
  hostId: string;
  projectId?: string;
  stores: ResolvedStorePaths;
}): StoreMetadataContext {
  return {
    storeKey: args.storeKey,
    hostId: args.hostId,
    projectId: args.projectId,
    sharedPortable: args.stores.sharedPortable,
  };
}

function deterministicConflictWarning(args: { candidate: PersistenceCandidate; existing: string | null; titleConflict?: { fileName: string } }): string {
  const conflicts = [
    ...(args.existing !== null ? ["same-file existing memory"] : []),
    ...(args.titleConflict ? [`same-title MEMORY.md entry ${args.titleConflict.fileName}`] : []),
  ];
  return `${args.candidate.fileName}: skipped candidate because ${conflicts.join(" and ")} requires mergeDecision to avoid overwriting or archiving existing memory`;
}

function deleteTitleMappingForFile<T extends { fileName: string }>(byTitle: Map<string, T>, title: string, fileName: string): void {
  if (byTitle.get(title)?.fileName === fileName) byTitle.delete(title);
}

async function archiveSupersededMemory(args: {
  backend: MemoryBackend;
  storeDir: string;
  fileName: string;
  archiveStamp: string;
}): Promise<{ ok: true } | { ok: false }> {
  try {
    await args.backend.archiveFile(args);
    return { ok: true };
  } catch (error) {
    if (isMissingPathError(error)) return { ok: false };
    throw error;
  }
}

function normalizeSaveExtractionRunnerResult(result: string | SaveExtractionRunnerResult): SaveExtractionRunnerResult {
  return typeof result === "string" ? { text: result } : result;
}

function normalizeMergeDecisionRunnerResult(result: string | MergeDecisionRunnerResult): MergeDecisionRunnerResult {
  return typeof result === "string" ? { text: result } : result;
}

function normalizeCandidateMetadata(candidate: PersistenceCandidate): PersistenceCandidate {
  const metadata = { ...candidate.metadata };
  metadata.type = normalizeMetadataType(metadata.type);
  metadata.scope = metadata.scope === "project" ? "project" : "personal";
  const normalized = { ...candidate, metadata };
  metadata.portability = metadata.portability === "host-local" || shouldUseHostLocalCandidate(normalized) ? "host-local" : "shared";
  return normalized;
}

function normalizeMetadataType(type: string | undefined): "user" | "feedback" | "project" | "reference" {
  switch ((type ?? "").trim().toLowerCase()) {
    case "feedback":
      return "feedback";
    case "project":
    case "decision":
      return "project";
    case "reference":
      return "reference";
    case "user":
    case "preference":
    case "instruction":
      return "user";
    default:
      return "reference";
  }
}

function parseLlmCandidates(raw: string): PersistenceCandidate[] {
  const parsed = parseJsonObject(raw);
  const values = Array.isArray(parsed) ? parsed : isRecord(parsed) && Array.isArray(parsed.candidates) ? parsed.candidates : null;
  if (!values) throw new Error("saveExtraction did not return a candidates array");
  return values.slice(0, 20).map((value) => normalizeLlmCandidate(value)).filter((candidate): candidate is PersistenceCandidate => Boolean(candidate));
}

function normalizeLlmCandidate(value: unknown): PersistenceCandidate | null {
  if (!isRecord(value)) return null;
  const body = stringValue(value.body).trim();
  const title = truncate((stringValue(value.title) || titleFromStatement(body)).trim(), 80);
  if (!body || !title) return null;
  const description = truncate((stringValue(value.description) || body).trim(), 160);
  const metadataInput = isRecord(value.metadata) ? value.metadata : {};
  const metadata: Record<string, string> = {};
  for (const [key, metadataValue] of Object.entries(metadataInput)) {
    if (typeof metadataValue === "string" && metadataValue.trim()) metadata[key] = metadataValue.trim();
  }
  metadata.type = normalizeMetadataType(metadata.type);
  metadata.scope = metadata.scope === "project" ? "project" : "personal";
  metadata.portability = metadata.portability === "host-local" || shouldUseHostLocalStore(body) ? "host-local" : "shared";
  return normalizeCandidateMetadata({
    fileName: safeMemoryFileName(stringValue(value.fileName) || title),
    title,
    description,
    body,
    metadata,
    confidence: typeof value.confidence === "number" ? Math.max(0, Math.min(1, value.confidence)) : 0.85,
  });
}

function parseJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i) ?? trimmed.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (!match) throw new Error("saveExtraction returned invalid JSON");
    return JSON.parse(match[1]);
  }
}

function buildSaveExtractionPrompt(exchangeText: string): string {
  return [
    "Current exchange:",
    "<exchange>",
    exchangeText,
    "</exchange>",
    "Extract only durable memory candidates. Return JSON only.",
  ].join("\n");
}

export function sanitizeExchangeTextForSaveExtractionModel(exchangeText: string): string {
  const lines: string[] = [];
  const secretRedactedExchange = redactSecrets(exchangeText);
  let redactingRole: string | null = null;
  let emittedRedaction = false;
  for (const line of secretRedactedExchange.split(/\r?\n/)) {
    if (redactingRole) {
      if (line.trim() === "") {
        redactingRole = null;
        emittedRedaction = false;
        lines.push(line);
        continue;
      }
      if (!emittedRedaction) lines.push(`${redactingRole}: [redacted ${redactingRole} output]`);
      emittedRedaction = true;
      continue;
    }

    const prefixed = rolePrefixedLine(line);
    if (prefixed) {
      redactingRole = toolOutputRoleLabel(prefixed.role);
      emittedRedaction = false;
      if (redactingRole) {
        lines.push(`${redactingRole}: [redacted ${redactingRole} output]`);
        emittedRedaction = true;
      } else {
        lines.push(`${prefixed.role}: ${redactSecrets(prefixed.text)}`);
      }
      continue;
    }
    lines.push(redactSecrets(line));
  }
  return lines.join("\n").trim();
}

function buildMergeDecisionPrompt(args: { candidate: PersistenceCandidate; existing: string | null; supersededFileName?: string; supersededText: string | null }): string {
  return [
    "A new memory candidate conflicts with an existing memory.",
    "Candidate:",
    JSON.stringify({ title: args.candidate.title, fileName: args.candidate.fileName, description: args.candidate.description, body: args.candidate.body, metadata: args.candidate.metadata }, null, 2),
    "Existing same-file memory:",
    args.existing ? sanitizeMemoryTextForModelPrompt(args.existing) : "(none)",
    "Existing same-title memory:",
    args.supersededText ? `${args.supersededFileName ?? "(unknown)"}\n${sanitizeMemoryTextForModelPrompt(args.supersededText)}` : "(none)",
    "Decide whether to replace, merge, or skip.",
  ].join("\n\n");
}

function parseMergeDecision(raw: string): { action: "replace" | "merge" | "skip"; title?: string; description?: string; body?: string; metadata?: Record<string, string> } {
  const parsed = parseJsonObject(raw);
  if (!isRecord(parsed)) throw new Error("mergeDecision did not return an object");
  const action = parsed.action === "skip" || parsed.action === "merge" || parsed.action === "replace" ? parsed.action : "replace";
  const body = stringValue(parsed.body).trim() || stringValue(parsed.content).trim();
  const metadata: Record<string, string> = {};
  if (isRecord(parsed.metadata)) {
    for (const [key, value] of Object.entries(parsed.metadata)) if (typeof value === "string" && value.trim()) metadata[key] = value.trim();
  }
  if (metadata.type) metadata.type = normalizeMetadataType(metadata.type);
  return {
    action,
    title: stringValue(parsed.title).trim() || undefined,
    description: stringValue(parsed.description).trim() || undefined,
    body: body || undefined,
    metadata: Object.keys(metadata).length ? metadata : undefined,
  };
}

async function readOptionalText(backend: MemoryBackend, path: string): Promise<string | null> {
  try {
    return await backend.readText(path);
  } catch {
    return null;
  }
}

export function sanitizeMemoryTextForModelPrompt(text: string): string {
  const redacted = redactSecrets(text);
  if (looksSecret(text) && redacted === text) return "[redacted sensitive memory body]";
  return redacted;
}

function redactSecrets(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED_SECRET]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]{10,}\b/gi, "Bearer [REDACTED_SECRET]")
    .replace(/\b(?:sk|pk|ghp|github_pat|xox[baprs]|glpat|ya29|AIza)[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_SECRET]")
    .replace(/\b(api[_\s-]?key|token|secret|password|passwd|credential|client[_\s-]?secret|access[_\s-]?token|refresh[_\s-]?token)\b\s*(?:is|:|=|=>)\s*["']?[^\s"'`,;]{6,}/gi, "$1=[REDACTED_SECRET]")
    .replace(/\b(api[_\s-]?key|token|secret|password|passwd|credential|client[_\s-]?secret|access[_\s-]?token|refresh[_\s-]?token)\b\s+["']?[A-Za-z0-9_./+=-]{10,}\b/gi, "$1 [REDACTED_SECRET]");
}

function userAuthoredTextFromMessages(messages: readonly unknown[]): string {
  return messages
    .filter((message): message is Record<string, unknown> => isRecord(message) && message.role === "user")
    .map((message) => contentText(message.content))
    .filter((text) => text.trim().length > 0)
    .join("\n\n");
}

function userAuthoredTextFromExchangeText(exchangeText: string): string {
  const lines = exchangeText.split(/\n+/);
  const sawRolePrefix = lines.some((line) => rolePrefixedLine(line) !== null);
  if (!sawRolePrefix) return exchangeText;

  const userLines: string[] = [];
  let currentRole: string | null = null;
  for (const line of lines) {
    const prefixed = rolePrefixedLine(line);
    if (prefixed) {
      currentRole = prefixed.role;
      if (currentRole === "user" && prefixed.text.trim()) userLines.push(prefixed.text);
      continue;
    }
    if (currentRole === "user") userLines.push(line);
  }
  return userLines.join("\n");
}

function rolePrefixedLine(line: string): { role: string; text: string } | null {
  const match = line.match(/^\s*(user|assistant|toolResult|tool|system|developer|function)\s*:\s*(.*)$/i);
  return match ? { role: canonicalRoleLabel(match[1]), text: match[2] } : null;
}

function messageText(message: unknown): string {
  if (!isRecord(message)) return "";
  const role = typeof message.role === "string" ? canonicalRoleLabel(message.role) : "message";
  const redactedRole = toolOutputRoleLabel(role);
  if (redactedRole) return `${redactedRole}: [redacted ${redactedRole} output]`;
  const content = contentText(message.content);
  return content ? `${role}: ${content}` : "";
}

function canonicalRoleLabel(role: string): string {
  return role.toLowerCase() === "toolresult" ? "toolResult" : role.toLowerCase();
}

function toolOutputRoleLabel(role: string): string | null {
  const normalized = role.toLowerCase();
  if (normalized === "toolresult") return "toolResult";
  return normalized === "tool" || normalized === "function" ? normalized : null;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => isRecord(part) && part.type === "text" && typeof part.text === "string" ? part.text : "")
    .filter(Boolean)
    .join("\n");
}

function assistantText(message: AssistantMessage): string {
  return message.content
    .map((part) => part.type === "text" ? part.text : "")
    .filter(Boolean)
    .join("\n");
}

function splitSignalLines(text: string): string[] {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function cleanStatement(value: string): string {
  return value.replace(/^[-*\s]+/, "").replace(/\s+/g, " ").trim();
}

function inferScope(text: string, fallback: "personal" | "project"): "personal" | "project" {
  return /\b(this|the)\s+(project|repo|repository)|\bproject\b|\brepo\b|\brepository\b/i.test(text) ? "project" : fallback;
}

function titleFromStatement(statement: string): string {
  const words = statement.replace(/https?:\/\/\S+/gi, "external reference").split(/\s+/).filter(Boolean).slice(0, 8).join(" ");
  return truncate(capitalize(words.replace(/[.?!]+$/, "")), 80) || "Memory note";
}

function urlTitle(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.split("/").filter(Boolean).slice(0, 2).join(" /");
    return path ? `${parsed.hostname} ${path}` : parsed.hostname;
  } catch {
    return url;
  }
}

function safeMemoryFileName(input: string): string {
  const base = input.endsWith(".md") ? input.slice(0, -3) : input;
  const slug = base
    .toLowerCase()
    .replace(/https?:\/\//g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return `${slug || `memory-${shortHash(input)}`}.md`;
}

function shortHash(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 8);
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max - 1).trimEnd() + "…";
}

function capitalize(value: string): string {
  return value.length ? value[0].toUpperCase() + value.slice(1) : value;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function assertSafeCandidateFileName(fileName: string): void {
  if (fileName.length === 0 || fileName === "." || fileName === ".." || fileName.includes("\0") || posix.basename(fileName) !== fileName || win32.basename(fileName) !== fileName) {
    throw new Error(`Invalid candidate fileName: ${fileName}`);
  }
}

function shouldUseHostLocalCandidate(candidate: PersistenceCandidate): boolean {
  return shouldUseHostLocalStore(candidateSafetyText(candidate));
}

export function memoryCandidateLooksSecret(candidate: MemorySafetyCandidate): boolean {
  return looksSecret(candidateSafetyText(candidate));
}

function candidateLooksSecret(candidate: PersistenceCandidate): boolean {
  return memoryCandidateLooksSecret(candidate);
}

function candidateSafetyText(candidate: MemorySafetyCandidate): string {
  return [
    candidate.title,
    candidate.description,
    candidate.body,
    ...Object.entries(candidate.metadata).flatMap(([key, value]) => [`${key}: ${value}`, value]),
  ].join("\n");
}

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._~+\/=-]{10,}\b/i,
  /\b(?:sk|pk|ghp|github_pat|xox[baprs]|glpat|ya29|AIza)[A-Za-z0-9_-]{8,}\b/i,
  /\b(?:api[_\s-]?key|token|secret|password|passwd|credential|client[_\s-]?secret|access[_\s-]?token|refresh[_\s-]?token)\b\s*(?:is|:|=|=>)\s*["']?[^\s"'`,;]{6,}/i,
  /\b(?:api[_\s-]?key|token|secret|password|passwd|credential|client[_\s-]?secret|access[_\s-]?token|refresh[_\s-]?token)\b\s+["']?[A-Za-z0-9_./+=-]{10,}\b/i,
];

function looksSecret(text: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(text));
}

function isMissingPathError(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
