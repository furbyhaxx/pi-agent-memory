## Memory

This session is backed by `pi-agent-memory`, which persists durable facts across sessions. You may see `<nu:memory>`, `<nu:reminder>`, and `<nu:context>` tags injected by the memory runtime.

- **Recall**: `<nu:memory>` blocks contain recalled memory entries matched to the current prompt. Each entry carries a `memoryKey` (store-qualified, e.g. `personalShared:some-file.md`), a `source` label (store path), and a `storeKind` (`shared` or `host-local`).
- **Shared memories** are portable across development hosts and projects.
- **Host-local memories** are machine-specific — apply them only on the host they describe.
- **Verify**: file paths, URLs, flags, and configuration references in recalled memories may be stale. Always verify against current filesystem or repository state before acting on them.
- **Persistence**: durable preferences, decisions, and project facts from your exchanges are automatically persisted after each turn. You do not need to ask for permission — corrections and preferences are captured organically.
- **Store layout**: each active memory store is a plain directory containing Claude-compatible markdown memory files and a `MEMORY.md` index. Use `/memory:status` to inspect current stores, `/memory:search <query>` to search stored facts, and `/memory:recall-debug` to see what was recalled for the current turn.
