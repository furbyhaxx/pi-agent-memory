import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { hostname } from "node:os";
import { loadMemoryConfig } from "./config.ts";
import { registerMemoryCommands } from "./commands.ts";
import { MemoryEngine } from "./engine.ts";
import { resolveHostId } from "./identity.ts";
import { resolveStorePaths } from "./stores.ts";

export default function piAgentMemoryExtension(pi: ExtensionAPI) {
  const engine = new MemoryEngine();
  const trustedProjects = new Set<string>();
  registerMemoryCommands(pi, engine);

  // @ts-expect-error project_trust is documented by pi but missing from the published ExtensionAPI overloads.
  pi.on("project_trust", async (event, ctx) => {
    if (!ctx.hasUI) return { trusted: "undecided" as const };
    const ok = await ctx.ui.confirm(
      "Trust project-local files?",
      `${event.cwd}\n\npi-agent-memory only enables project memory after trust is granted.`,
    );
    if (ok) {
      trustedProjects.add(event.cwd);
      return { trusted: "yes" as const, remember: true };
    }
    return { trusted: "no" as const, remember: true };
  });

  pi.on("session_start", async (_event, ctx) => {
    const configResult = loadMemoryConfig(ctx.cwd, getAgentDir());
    const hostId = resolveHostId({ configuredHostId: configResult.config.memory.hostId, hostname: hostname() });
    const stores = resolveStorePaths({
      agentDir: getAgentDir(),
      sharedRoot: configResult.config.memory.sharedRoot,
      hostId,
      projectId: undefined,
      enableProjectStore: trustedProjects.has(ctx.cwd),
    });
    engine.noteRuntimeState({
      hostId,
      projectId: undefined,
      sharedPortable: stores.sharedPortable,
      configSources: configResult.sources,
      lastDreamAt: undefined,
    });
  });

  pi.on("before_agent_start", async (event, _ctx) => {
    const reminder = [
      "Shared memory is enabled through pi-agent-memory.",
      "Use recalled memories as background context and verify stale file or flag references before relying on them.",
    ].join("\n");
    engine.noteRecallDebug({
      prompt: event.prompt,
      shortlist: [],
      selected: [],
      reminder,
    });
    return {
      systemPrompt: `${event.systemPrompt}\n\n<memory-runtime>\n${reminder}\n</memory-runtime>`,
    };
  });
}
