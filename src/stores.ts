import { join } from "node:path";
import type { MemoryStoreKey } from "./engine.ts";

export interface ResolvedStorePaths {
  personalShared: string;
  personalLocal: string;
  projectShared?: string;
  projectLocal?: string;
  sharedPortable: boolean;
}

export type MemoryStoreScope = "personal" | "project";
export type MemoryStorePortability = "portable" | "agent-local" | "host-local";
export type MemoryStoreKind = "shared" | "host-local";

export interface ActiveMemoryStore {
  key: MemoryStoreKey;
  path: string;
  scope: MemoryStoreScope;
  portability: MemoryStorePortability;
  kind: MemoryStoreKind;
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

export function listActiveStores(stores: ResolvedStorePaths): ActiveMemoryStore[] {
  const activeStores: ActiveMemoryStore[] = [
    {
      key: "personalShared",
      path: stores.personalShared,
      scope: "personal",
      portability: stores.sharedPortable ? "portable" : "agent-local",
      kind: "shared",
    },
    {
      key: "personalLocal",
      path: stores.personalLocal,
      scope: "personal",
      portability: "host-local",
      kind: "host-local",
    },
  ];
  if (stores.projectShared) {
    activeStores.push({
      key: "projectShared",
      path: stores.projectShared,
      scope: "project",
      portability: stores.sharedPortable ? "portable" : "agent-local",
      kind: "shared",
    });
  }
  if (stores.projectLocal) {
    activeStores.push({
      key: "projectLocal",
      path: stores.projectLocal,
      scope: "project",
      portability: "host-local",
      kind: "host-local",
    });
  }
  return activeStores;
}
