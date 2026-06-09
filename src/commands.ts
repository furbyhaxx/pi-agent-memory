import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { MemoryEngine } from "./engine.ts";

export const MEMORY_COMMAND_SPECS = [
  { name: "memory:status", description: "Show active stores, host/project identity, and dream state." },
  { name: "memory:inspect", description: "Show the current in-memory runtime snapshot." },
  { name: "memory:search", description: "Search loaded memories and index hooks." },
  { name: "memory:recall-debug", description: "Show shortlist, selected memories, and injected reminder text." },
  { name: "memory:dream", description: "Force a full dream pass for active stores." },
  { name: "memory:reindex", description: "Rebuild MEMORY.md from active memory files." },
  { name: "memory:prune", description: "Run deterministic maintenance and pruning." },
  { name: "memory:project-id", description: "Show project fingerprint inputs and resolved project id." },
  { name: "memory:models", description: "Show configured per-action model chains." },
  { name: "memory:config", description: "Show merged memory config and source files." },
] as const;

export function registerMemoryCommands(pi: ExtensionAPI, engine: MemoryEngine): void {
  for (const spec of MEMORY_COMMAND_SPECS) {
    pi.registerCommand(spec.name, {
      description: spec.description,
      handler: async (_args, ctx) => {
        const body = spec.name === "memory:recall-debug" ? engine.renderRecallDebugReport() : engine.renderStatusReport();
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
