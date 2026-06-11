# pi-agent-memory

Claude-style portable memory for pi. `pi-agent-memory` runs as an always-on pi package extension, resolves shared and host-local memory stores, recalls matching memories into the system prompt, persists durable memories after agent turns, and performs maintenance/dream passes over the active stores.

## Install

Install from the GitHub repository:

```sh
pi install git:https://github.com/furbyhax/pi-agent-memory.git
```

Pin a tag or commit when installing a release:

```sh
pi install git:https://github.com/furbyhax/pi-agent-memory.git@v0.1.0
```

Or install from a local checkout:

```sh
git clone https://github.com/furbyhax/pi-agent-memory.git
cd pi-agent-memory
npm install
pi install ./
```

For a one-off test without installing, run pi with the package path:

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
    "projectId": "optional-manual-project-id",
    "recall": {
      "maxCandidates": 8,
      "maxInjected": 5,
      "maxReminderChars": 6000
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

- `sharedRoot`: portable shared memory root. If omitted, shared stores fall back under the pi agent directory.
- `hostId`: host-local store id. If omitted, the current hostname is slugified.
- `projectId`: optional manual project-store id override. When set, it is slugified and used instead of the computed fingerprint registry mapping.
- `recall.maxCandidates`: number of indexed memories shortlisted before injection.
- `recall.maxInjected`: maximum full memory bodies injected into a turn.
- `recall.maxReminderChars`: maximum characters in the injected memory reminder.
- `dream.*`: thresholds for scheduled dream maintenance.
- `modelChains.*`: ordered model references for each LLM-assisted action. Model references use `provider/model-id` or `provider/model-id:thinkingLevel`. Empty chains use the current session model as an implicit fallback when available; otherwise deterministic behavior is used. `mergeDecision` is used when persistence encounters an existing/superseded memory conflict; `stalenessVerification` is used before dream/prune archives when available.

## Commands

Commands post a report message to the transcript. Mutating commands update active memory stores.

```text
/memory:status        Report active stores, host/project identity, indexed recall counts, selected recall body count, persistence, and dream state. Report-only.
/memory:inspect       Report the current in-memory runtime snapshot. Report-only.
/memory:search <q>    Search active MEMORY.md indexes and memory file bodies. Read-only.
/memory:recall-debug  Report the last recall shortlist, selected memories, reminder text, and runtime warnings. Report-only.
/memory:dream         Run dream maintenance over active stores now; may reindex, prune/archive duplicate or obsolete memories, create planned memories when model-backed planning succeeds, and update dream metadata.
/memory:reindex       Rebuild MEMORY.md indexes for active stores and update store maintenance metadata.
/memory:prune         Archive duplicate-title memory files within each active store, then reindex and update store maintenance metadata.
/memory:project-id    Report project fingerprint inputs and the resolved stable project id. Report-only.
/memory:models        Report configured per-action model chains and last model/fallback usage. Report-only.
/memory:config        Report merged memory config values and source files. Report-only.
```

## pi-agent-system integration

When `pi-agent-system` is installed alongside `pi-agent-memory`, recalled memories are injected through the `nu:` runtime protocol instead of the system prompt. This gives you:

- **Better eviction resistance** — memories travel in the runtime tail near model calls, not appended to the cacheable prompt prefix.
- **Deduplication** — same-store memories replace previous injections.
- **TTL-aware** — recall reminders expire after one turn by default.
- **Protocol-level framing** — memories and reminders use `<nu:memory>` and `<nu:reminder>` tags the model already understands from pi-agent-system's vocabulary.

A Handlebars partial is bundled at `templates/partials/pi-agent-memory.md`. Use `/system-prompt:eject` from pi-agent-system to copy it into your project, then reference it in your `SYSTEM.md`:

```handlebars
{{> pi-agent-memory}}
```

When `pi-agent-system` is **not** installed, pi-agent-memory falls back to direct system prompt injection — the bridge is a silent no-op with zero import overhead.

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

Project stores are enabled only when the project is trusted. If `memory.projectId` is configured, that slugified override is used for project store paths. Otherwise stable project ids are recorded in:

```text
${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-agent-memory/registry/projects.json
```

Each store uses Claude-compatible markdown memory files plus a `MEMORY.md` index and store metadata:

```text
<store>/
  MEMORY.md
  .pi-store.json
  some-memory.md
  .archive/
    old-memory__2026-06-09T12-00-00Z.md
```

## Runtime behavior

On session start the extension:

1. Resolves pi's agent directory and the effective project trust state.
2. Loads merged global/project config, honoring project config only for trusted projects.
3. Resolves host id, project fingerprint, stable project id, and active store paths.
4. Increments per-store session counters in `.pi-store.json`.
5. Loads indexed memory entries from active stores.
6. Runs scheduled dream maintenance when all configured dream thresholds are due.

Before each agent turn, it reloads active `MEMORY.md` indexes, selects matching memories for the user prompt, loads selected memory bodies, optionally uses configured/session models for selection and synthesis, and injects a `<memory-runtime>` reminder into the system prompt when selected memories produce reminder text. Recall candidates include store/source identity so same-named memories from different stores remain distinguishable, and injected reminders are framed as background context to verify.

After each agent turn, it extracts durable memories from the exchange, writes created/updated markdown memory files into the appropriate shared or host-local store, refreshes `MEMORY.md`, increments mutation counters, refreshes recall state, and may run scheduled dream maintenance if thresholds are due. Extraction uses the `saveExtraction` model chain or session-model fallback when available; otherwise deterministic extraction is used. Raw tool output and obvious secret-bearing text are redacted before model extraction, and secret-looking or low-confidence candidates are skipped. If one store is unavailable, other active stores continue operating and warnings are recorded.

Dream maintenance considers full active memory bodies and recent transcript previews discovered recursively under Pi session directories. With a usable `dream` model chain or session model it can apply model-planned creates/archives; otherwise it performs deterministic prune/reindex maintenance. Dream runs update `lastDreamAt` and reset dream session/mutation counters.

### pi-agent-system bridge

pi-agent-memory emits memory, reminder, and context events on Pi's global event bus. `pi-agent-system` consumes them through its `nu:` broker without requiring pi-agent-memory to import from the package. This keeps the packages decoupled while allowing rich runtime integration.

Trust gating follows pi project trust:

- Project config and project stores are disabled when project trust is not granted.
- The extension participates in pi's `project_trust` flow when loaded as a user/global or CLI extension, honoring remembered decisions and prompting only when UI is available.
- `--approve` enables project memory for the current run; `--no-approve` disables it.
