import { join } from "node:path";

export interface ResolvedStorePaths {
  personalShared: string;
  personalLocal: string;
  projectShared?: string;
  projectLocal?: string;
  sharedPortable: boolean;
}

export function resolveStorePaths(args: {
  agentDir: string;
  sharedRoot?: string;
  hostId: string;
  projectId?: string;
  enableProjectStore: boolean;
}): ResolvedStorePaths {
  const sharedRoot = args.sharedRoot || join(args.agentDir, "pi-agent-memory", "shared-fallback");
  const hostRoot = join(args.agentDir, "pi-agent-memory", "hosts", args.hostId);
  return {
    personalShared: join(sharedRoot, "personal"),
    personalLocal: join(hostRoot, "personal"),
    projectShared: args.enableProjectStore && args.projectId ? join(sharedRoot, "projects", args.projectId) : undefined,
    projectLocal: args.enableProjectStore && args.projectId ? join(hostRoot, "projects", args.projectId) : undefined,
    sharedPortable: Boolean(args.sharedRoot),
  };
}
