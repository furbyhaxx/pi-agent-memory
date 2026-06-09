# Changelog

## 0.1.0

- Added an always-on pi extension entry point for Claude-style memory.
- Added config loading from global and trusted project `pi-agent-memory.json` files.
- Added per-action model fallback-chain parsing.
- Added host and project identity helpers plus shared/local store resolution.
- Added Claude-compatible memory markdown and `MEMORY.md` codecs.
- Added filesystem backend helpers, archive moves, deterministic reindexing, and dream thresholds.
- Added automatic recall injection from active memory stores.
- Added recall-debug state and the `/memory:*` command namespace.
