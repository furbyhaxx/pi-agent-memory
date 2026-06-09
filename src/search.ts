import { join } from "node:path";
import type { MemoryBackend } from "./backend.ts";
import { isSafeMemoryFileName, parseMemoryFile, parseMemoryIndexWithWarnings, type MemoryIndexEntry } from "./memory-files.ts";
import { listActiveStores, type ResolvedStorePaths } from "./stores.ts";
import type { MemoryStoreKey } from "./engine.ts";

export type MemorySearchMatchLocation = "index" | "body";

export interface MemorySearchHit {
  storeKey: MemoryStoreKey;
  storePath: string;
  fileName: string;
  title: string;
  hook: string;
  matchedIn: MemorySearchMatchLocation[];
  snippet: string;
}

export interface MemorySearchResult {
  query: string;
  hits: MemorySearchHit[];
  warnings: string[];
}

interface MutableHit extends MemorySearchHit {
  matchedIn: MemorySearchMatchLocation[];
}

export async function searchMemoryStores(args: {
  backend: MemoryBackend;
  stores: ResolvedStorePaths;
  query: string;
}): Promise<MemorySearchResult> {
  const query = args.query.trim();
  if (!query) return { query, hits: [], warnings: [] };

  const hits: MutableHit[] = [];
  const warnings: string[] = [];
  const normalizedQuery = normalize(query);

  for (const store of listActiveStores(args.stores)) {
    try {
      const hitByFile = new Map<string, MutableHit>();
      const indexByFile = new Map<string, MemoryIndexEntry>();
      const indexText = await args.backend.readText(join(store.path, "MEMORY.md"));
      if (indexText !== null) {
        const parsed = parseMemoryIndexWithWarnings(indexText);
        warnings.push(
          ...parsed.warnings.map(
            (warning) => `${store.key}/MEMORY.md:${warning.lineNumber}: ${warning.reason}: ${warning.line}`,
          ),
        );
        for (const entry of parsed.entries) {
          indexByFile.set(entry.fileName, entry);
          if (matchesQuery([entry.title, entry.fileName, entry.hook], normalizedQuery)) {
            upsertHit(hitByFile, {
              storeKey: store.key,
              storePath: store.path,
              fileName: entry.fileName,
              title: entry.title,
              hook: entry.hook,
              matchedIn: ["index"],
              snippet: entry.hook,
            });
          }
        }
      }

      const files = (await args.backend.listMarkdownFiles(store.path))
        .filter((file) => file.endsWith(".md") && file !== "MEMORY.md" && isSafeMemoryFileName(file))
        .sort();
      for (const file of files) {
        const contents = await args.backend.readText(join(store.path, file));
        if (contents === null) continue;
        try {
          const record = parseMemoryFile(contents);
          const indexEntry = indexByFile.get(file);
          const searchable = [
            file,
            record.name,
            record.description,
            ...Object.entries(record.metadata).flatMap(([key, value]) => [key, value]),
            record.body,
          ];
          if (!matchesQuery(searchable, normalizedQuery)) continue;
          upsertHit(hitByFile, {
            storeKey: store.key,
            storePath: store.path,
            fileName: file,
            title: record.description || indexEntry?.title || record.name || file,
            hook: indexEntry?.hook || record.description || record.name || file,
            matchedIn: ["body"],
            snippet: snippetFor(record.body || record.description || record.name, query),
          });
        } catch (error) {
          warnings.push(`${store.key}/${file}: failed to parse memory file: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      hits.push(...[...hitByFile.values()].sort((a, b) => a.fileName.localeCompare(b.fileName)));
    } catch (error) {
      warnings.push(`${store.key}: failed to search store: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { query, hits, warnings };
}

export function renderMemorySearchReport(args: { query: string; result: MemorySearchResult }): string {
  const query = args.query.trim();
  if (!query) {
    return [
      "pi-agent-memory search",
      "Usage: /memory:search <query>",
      "No search was executed because the query was empty.",
    ].join("\n");
  }

  const lines = [
    "pi-agent-memory search",
    `- query: ${query}`,
    `- hits: ${args.result.hits.length}`,
  ];

  if (args.result.hits.length === 0) {
    lines.push("- no matching memories found in active stores");
  } else {
    for (const hit of args.result.hits) {
      lines.push(`- ${hit.storeKey}/${hit.fileName} (${hit.matchedIn.join("+")}): ${hit.title}`);
      if (hit.snippet) lines.push(`  ${hit.snippet}`);
    }
  }

  lines.push("- warnings:");
  lines.push(...(args.result.warnings.length ? args.result.warnings.map((warning) => `  - ${warning}`) : ["  - (none)"]));
  return lines.join("\n");
}

function upsertHit(hitByFile: Map<string, MutableHit>, next: MutableHit): void {
  const existing = hitByFile.get(next.fileName);
  if (!existing) {
    hitByFile.set(next.fileName, next);
    return;
  }
  for (const location of next.matchedIn) {
    if (!existing.matchedIn.includes(location)) existing.matchedIn.push(location);
  }
  if (!existing.snippet && next.snippet) existing.snippet = next.snippet;
  if ((!existing.title || existing.title === existing.fileName) && next.title) existing.title = next.title;
  if (!existing.hook && next.hook) existing.hook = next.hook;
}

function matchesQuery(values: string[], normalizedQuery: string): boolean {
  return values.some((value) => normalize(value).includes(normalizedQuery));
}

function snippetFor(value: string, query: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= 160) return compact;
  const index = normalize(compact).indexOf(normalize(query));
  if (index < 0) return `${compact.slice(0, 157)}...`;
  const start = Math.max(0, index - 60);
  const end = Math.min(compact.length, index + query.length + 100);
  return `${start > 0 ? "..." : ""}${compact.slice(start, end)}${end < compact.length ? "..." : ""}`;
}

function normalize(value: string): string {
  return value.toLocaleLowerCase();
}
