/**
 * Zero-dependency bridge for pi-agent-system's `nu:` runtime injection protocol.
 *
 * pi-agent-memory emits `nu:memory`, `nu:reminder`, and `nu:context` events
 * on Pi's global event bus when available. pi-agent-system's event bridge
 * consumes them through the `nu:` broker, which deduplicates, applies TTL, and
 * serializes them as `<nu:memory>`, `<nu:reminder>`, and `<nu:context>` tags
 * in the hidden runtime tail near model calls.
 *
 * When pi-agent-system is not installed or `pi.events` is unavailable, the
 * bridge is a silent no-op — pi-agent-memory falls back to direct system prompt
 * injection.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface NuEventsLike {
  emit(name: string, ...args: unknown[]): boolean;
  on(name: string, listener: (...args: any[]) => void): unknown;
  off(name: string, listener: (...args: any[]) => void): unknown;
}

export interface NuBridge {
  /** Whether the pi-agent-system bridge is available. */
  readonly ready: boolean;
  /** Emit a memory into the `nu:` runtime tail. */
  memory(args: { text: string; key: string }): void;
  /** Emit a reminder into the `nu:` runtime tail. */
  reminder(args: { text: string; options?: { dedupeKey?: string; ttlTurns?: number; lane?: "live" | "queued" } }): void;
  /** Emit runtime context into the `nu:` runtime tail. */
  context(args: { text: string; scope?: string }): void;
}

/** Try to construct a `nu:` bridge from Pi's global event bus. */
export function createNuBridge(pi: ExtensionAPI): NuBridge {
  const events = (pi as ExtensionAPI & { events?: NuEventsLike }).events;
  if (!events) return noopBridge();

  let ready = false;

  const onReady = () => {
    ready = true;
  };
  events.on("nu:ready", onReady);
  // Ask pi-agent-system to re-broadcast nu:ready if it loaded before us
  events.emit("nu:hello");

  return {
    get ready() {
      return ready;
    },
    memory({ text, key }) {
      events.emit("nu:memory", { text, options: { source: `pi-agent-memory:${key}` } });
    },
    reminder({ text, options }) {
      events.emit("nu:reminder", { text: text.trim(), options });
    },
    context({ text, scope }) {
      events.emit("nu:context", { text: text.trim(), options: scope ? { scope: `pi-agent-memory:${scope}` } : {} });
    },
  };
}

function noopBridge(): NuBridge {
  return {
    ready: false,
    memory: () => {},
    reminder: () => {},
    context: () => {},
  };
}
