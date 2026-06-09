import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { MemoryEngine } from "./engine.ts";

export type MemoryCommandExecutor = (command: typeof MEMORY_COMMAND_SPECS[number]["name"], args: string, ctx: ExtensionCommandContext) => Promise<string> | string;

export const MEMORY_COMMAND_SPECS = [
  { name: "memory:status", description: "Report active stores, host/project identity, indexed recall counts, selected recall body count, and dream state." },
  { name: "memory:inspect", description: "Report the current in-memory runtime snapshot without changing files." },
  { name: "memory:search", description: "Search active memory indexes and memory bodies. Usage: /memory:search <query>" },
  { name: "memory:recall-debug", description: "Report the last recall shortlist, selected memories, and reminder text." },
  { name: "memory:dream", description: "Run dream maintenance over active stores now." },
  { name: "memory:reindex", description: "Rebuild MEMORY.md indexes for active stores and update store maintenance metadata." },
  { name: "memory:prune", description: "Archive duplicate-title memory files within active stores, then reindex and update maintenance metadata." },
  { name: "memory:project-id", description: "Report project fingerprint inputs and resolved project id." },
  { name: "memory:models", description: "Report configured per-action model chains." },
  { name: "memory:config", description: "Report merged memory config values and source files." },
] as const;

export function registerMemoryCommands(pi: ExtensionAPI, engine: MemoryEngine, executor?: MemoryCommandExecutor): void {
  for (const spec of MEMORY_COMMAND_SPECS) {
    pi.registerCommand(spec.name, {
      description: spec.description,
      handler: async (args, ctx) => {
        const body = executor ? await executor(spec.name, args, ctx) : engine.renderCommandReport(spec.name);
        pi.sendMessage(
          {
            customType: "pi-agent-memory/command-report",
            content: body,
            display: true,
            details: { command: spec.name },
          },
          { triggerTurn: false },
        );
        if (ctx.hasUI) ctx.ui.notify(`${spec.name} posted to the transcript`, "info");
      },
    });
  }
}
