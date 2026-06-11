import assert from "node:assert/strict";
import { createNuBridge, type NuBridge, type NuEventsLike } from "../src/nu-bridge.ts";

// ── noop when pi.events is absent ──────────────────────────────────────────
{
  const bridge = createNuBridge({} as any);
  assert.equal(bridge.ready, false, "bridge should not be ready without events");
  // No-ops must not throw.
  bridge.memory({ text: "test", key: "k" });
  bridge.reminder({ text: "test" });
  bridge.context({ text: "test", scope: "s" });
}

// ── receives nu:ready and nu:hello ─────────────────────────────────────────
{
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const events: NuEventsLike = {
    emit(name: string, ...args: unknown[]) {
      if (name === "nu:hello") return true;
      return false;
    },
    on(name: string, listener: (...args: unknown[]) => void) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name)!.push(listener);
      return undefined;
    },
    off() {},
  };

  const bridge = createNuBridge({ events } as any);
  assert.equal(bridge.ready, false, "bridge should not be ready until nu:ready fires");

  // Simulate pi-agent-system broadcasting nu:ready.
  const readyListeners = listeners.get("nu:ready") ?? [];
  for (const listener of readyListeners) listener();
  assert.equal(bridge.ready, true, "bridge should be ready after nu:ready");
}

// ── emits on nu:memory, nu:reminder, nu:context ────────────────────────────
{
  const emitted: Array<{ name: string; payload: unknown }> = [];
  const events: NuEventsLike = {
    emit(name: string, ...args: unknown[]) {
      emitted.push({ name, payload: args[0] ?? null });
      return true;
    },
    on() {
      // Immediately fire nu:ready on registration so tests don't need async.
      setTimeout(() => {
        const listener = (listeners.get("nu:ready") ?? [])[0];
        listener?.();
      }, 0);
      return undefined;
    },
    off() {},
  };
  const ready = new Map<string, Array<() => void>>();
  // Patch on to capture the nu:ready listener.
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const patchedEvents: NuEventsLike = {
    emit(name: string, ...args: unknown[]) {
      if (name === "nu:hello") return true;
      emitted.push({ name, payload: args[0] ?? null });
      return true;
    },
    on(name: string, listener: (...args: unknown[]) => void) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name)!.push(listener);
      return undefined;
    },
    off() {},
  };

  const bridge = createNuBridge({ events: patchedEvents } as any);

  // Fire nu:ready manually so ready becomes true.
  (listeners.get("nu:ready") ?? []).forEach((fn) => fn());
  assert.equal(bridge.ready, true, "bridge should be ready after manual nu:ready");

  bridge.memory({ text: "memory text", key: "test-key" });
  bridge.reminder({ text: "reminder text", options: { dedupeKey: "dk", ttlTurns: 2 } });
  bridge.context({ text: "context text", scope: "test-scope" });

  const memoryCall = emitted.find((event) => event.name === "nu:memory");
  assert.ok(memoryCall, "should emit nu:memory");
  assert.equal((memoryCall.payload as any).text, "memory text");

  const reminderCall = emitted.find((event) => event.name === "nu:reminder");
  assert.ok(reminderCall, "should emit nu:reminder");
  assert.equal((reminderCall.payload as any).text, "reminder text");
  assert.deepEqual((reminderCall.payload as any).options, { dedupeKey: "dk", ttlTurns: 2 });

  const contextCall = emitted.find((event) => event.name === "nu:context");
  assert.ok(contextCall, "should emit nu:context");
  assert.equal((contextCall.payload as any).text, "context text");
  assert.deepEqual((contextCall.payload as any).options, { scope: "pi-agent-memory:test-scope" });
}

console.log("nu-bridge tests passed");
