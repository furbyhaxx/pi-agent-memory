import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { MemoryEngine } from "./engine.ts";

export const MEMORY_COMMAND_SPECS = [
  { name: "memory:status", description: "Report active stores, host/project identity, indexed recall counts, selected recall body count, and dream state." },
  { name: "memory:inspect", description: "Report the current in-memory runtime snapshot without changing files." },
  { name: "memory:search", description: "Report indexed recall availability and last selected recall bodies; manual search is not implemented yet." },
  { name: "memory:recall-debug", description: "Report the last recall shortlist, selected memories, and reminder text." },
  { name: "memory:dream", description: "Report dream-maintenance wiring status; does not mutate stores yet." },
  { name: "memory:reindex", description: "Report reindex wiring status; does not rebuild files yet." },
  { name: "memory:prune", description: "Report prune wiring status; does not mutate stores yet." },
  { name: "memory:project-id", description: "Report project fingerprint inputs and resolved project id." },
  { name: "memory:models", description: "Report configured per-action model chains." },
  { name: "memory:config", description: "Report merged memory config values and source files." },
] as const;

export function registerMemoryCommands(pi: ExtensionAPI, engine: MemoryEngine): void {
  for (const spec of MEMORY_COMMAND_SPECS) {
    pi.registerCommand(spec.name, {
      description: spec.description,
      handler: async (_args, ctx) => {
        const body = engine.renderCommandReport(spec.name);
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
