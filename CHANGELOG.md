# Changelog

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
