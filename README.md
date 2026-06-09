# pi-agent-memory

Claude-style portable memory for pi. The v0.1 surface loads as an always-on pi extension, resolves shared and host-local memory stores, injects matching memories into the system prompt, and exposes `/memory:*` inspection commands.

## Install

Install from the repository remote:

```sh
pi install git:https://github.com/furbyhax/pi-agent-memory
```

Or from a local checkout:

```sh
git clone https://github.com/furbyhax/pi-agent-memory
cd pi-agent-memory
npm install
pi install ./
```

For a one-off test without installing, run pi with the extension path:

```sh
pi -e .
```

## Configuration

Config is optional. Defaults are used when no config files exist.

Config files are read in this order:

1. Global: `${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-agent-memory.json`
2. Project: `./.pi/pi-agent-memory.json` when the project is trusted by pi

Project config overrides global config. Both camelCase and snake_case keys are accepted.

Example:

```json
{
  "memory": {
    "sharedRoot": "/path/to/portable/pi-memory",
    "hostId": "work-laptop",
    "recall": {
      "maxCandidates": 8,
      "maxInjected": 5
    },
    "dream": {
      "minHoursBetweenRuns": 24,
      "minMutations": 12,
      "minSessions": 3
    },
    "modelChains": {
      "recallSelection": [],
      "recallSynthesis": [],
      "saveExtraction": [],
      "mergeDecision": [],
      "dream": [],
      "stalenessVerification": []
    }
  }
}
```

If `sharedRoot` is omitted, pi-agent-memory uses a local fallback under the pi agent directory. If `hostId` is omitted, the current hostname is slugified and used.

## Commands

All commands currently post a report message to the transcript. Commands marked report-only do not mutate memory files yet.

```text
/memory:status        Report active stores, host/project identity, loaded recall counts, and dream state.
/memory:inspect       Report the current in-memory runtime snapshot without changing files.
/memory:search        Report loaded recall availability; manual search is not implemented yet.
/memory:recall-debug  Report the last recall shortlist, selected memories, and reminder text.
/memory:dream         Report dream-maintenance wiring status; report-only.
/memory:reindex       Report reindex wiring status; report-only.
/memory:prune         Report prune wiring status; report-only.
/memory:project-id    Report project fingerprint inputs and the resolved project id.
/memory:models        Report configured per-action model chains.
/memory:config        Report merged memory config values and source files.
```

## Store layout

pi-agent-memory resolves four possible stores:

- Personal shared: `<sharedRoot>/personal`
- Project shared: `<sharedRoot>/projects/<projectId>`
- Personal host-local: `${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-agent-memory/hosts/<hostId>/personal`
- Project host-local: `${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-agent-memory/hosts/<hostId>/projects/<projectId>`

When `sharedRoot` is not configured, the shared root falls back to:

```text
${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-agent-memory/shared-fallback/
```

Project stores are enabled only when the project is trusted. The project registry is stored at:

```text
${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-agent-memory/projects.json
```

Each store uses Claude-compatible markdown memory files plus a `MEMORY.md` index:

```text
<store>/
  MEMORY.md
  some-memory.md
  .archive/
    old-memory__2026-06-09T12-00-00Z.md
```

## Runtime behavior

On session start the extension:

1. Resolves pi's agent directory and project trust state.
2. Loads merged config.
3. Resolves host id, project fingerprint, stable project id, and active store paths.
4. Loads indexed memory entries from active stores.

Before each agent turn, it reloads active stores and injects a `<memory-runtime>` reminder into the system prompt when memories match the user prompt.
