# Changelog

## 0.2.0

- **Refactored storage paths** from `pi-agent-memory` to `memory` across the codebase:
  - Config: `${PI_CODING_AGENT_DIR}/memory.json` (was `pi-agent-memory.json`)
  - Project config: `./.pi/memory.json` (was `pi-agent-memory.json`)
  - Store dir: `${PI_CODING_AGENT_DIR}/memory/` (was `pi-agent-memory/`)
  - Registry: `${PI_CODING_AGENT_DIR}/memory/registry/projects.json`
- Added zero-dependency `nu:` event bridge integration with `pi-agent-system`.
  - Recalled memories are injected through the `nu:memory` protocol when the bridge is available, with automatic deduplication, TTL, and model-call-adjacent positioning.
  - Persistence outcomes are surfaced as `nu:reminder` entries after each agent turn.
  - Falls back gracefully to direct system prompt injection when pi-agent-system is not installed.
- Bundled a Handlebars partial (`templates/partials/pi-agent-memory.md`) for pi-agent-system users to drop into their SYSTEM.md templates.
- Added nu-bridge unit tests covering noop, ready, and emit behavior.

## 0.1.0

Initial shipped v1 surface for `pi-agent-memory`.

- Added a pi package extension entry point with `pi` manifest support.
- Added config loading from global and trusted project `pi-agent-memory.json` files, including recall limits, dream thresholds, and per-action model chains.
- Added host identity, project fingerprinting, stable project id registry storage at `pi-agent-memory/registry/projects.json`, and shared/host-local store resolution.
- Added project trust gating so project config and project stores are only used for trusted projects.
- Added Claude-compatible markdown memory files, `MEMORY.md` indexes, `.archive/` archive moves, and per-store `.pi-store.json` metadata.
- Added automatic recall before each agent turn with deterministic selection/synthesis and optional model-chain/session-model routing.
- Added automatic persistence after each agent turn with deterministic extraction, optional `saveExtraction` model routing, store routing, index refresh, and mutation metadata updates.
- Added scheduled dream maintenance with threshold checks, transcript previews, deterministic prune/reindex fallback, optional model-planned creates/archives, and dream metadata resets.
- Added real `/memory:search`, `/memory:reindex`, `/memory:prune`, and `/memory:dream` actions.
- Added report-only `/memory:status`, `/memory:inspect`, `/memory:recall-debug`, `/memory:project-id`, `/memory:models`, and `/memory:config` commands.
- Added tests covering package metadata, config, trust, identity, stores, memory files, backend behavior, recall, runtime injection, persistence, metadata, search, maintenance, dream, transcripts, and command rendering.
