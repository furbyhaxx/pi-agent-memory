# pi-agent-memory — Claude-Style Portable Memory for pi — Design

**Date:** 2026-06-09
**Status:** Approved (pending written-spec review)
**Scope:** v1 for a new always-on global pi package named `pi-agent-memory`
**Depends on:** pi extensions, pi package loading, session events, system-prompt/context injection, and local session storage

## Context

The package should re-implement the Claude Code memory stack for pi, but not as a literal clone. The target is a **hybrid design**:

- keep Claude's core storage and recall model where it is paying off
- adapt the runtime behavior to pi's extension and session model
- add a first-class notion of **portable shared memory** across hosts
- keep **host-local facts** separate and clearly flagged
- support **per-memory-action model chains** using the existing project convention `provider/model[:thinkingLevel]`

The user wants the package to be:

- **always-on globally** for all pi sessions
- **fully automatic** for save, update, consolidation, and dream behavior
- **Claude-compatible at the file format core**, with pi-specific metadata extensions
- **observable and debuggable** through `/memory:*` commands, including `/memory:recall-debug`

## Goals

1. Recreate Claude-like memory behavior in pi:
   - one memory per markdown file
   - `MEMORY.md` as the always-cheap index
   - selective recall of full memory files
   - ongoing consolidation plus dream-style pruning
2. Support **portable shared memory** across multiple development hosts.
3. Support **host-local overlays** for non-portable facts such as localhost-only services, host-specific paths, and machine-specific setup.
4. Capture and optimize for:
   - user preferences and work style
   - important decisions
   - durable repo and project facts that are not trivially derivable from code or git history
5. Provide **per-action model routing** with ordered fallback chains and an implicit fallback to the current session model.
6. Keep all automation **reviewable** through plain files, command output, and structured logs.

## Non-Goals

1. Shipping any backend other than a filesystem/shared-directory backend in v1.
2. Exact internal prompt parity with Claude Code's private implementation details.
3. Automatic promotion of host-local memories into shared memory in v1.
4. Hidden proprietary storage or a database-first design; memory remains plain files.
5. Unnamespaced commands; all command surfaces live under `/memory:*`.

## Decision Summary

### Runtime approach
Use a **hybrid runtime**:

- Claude-like storage and recall semantics
- pi-native orchestration through an always-on extension
- deterministic maintenance where possible
- LLM-assisted judgment only where it materially improves quality

### Memory scopes
v1 uses three effective memory layers:

1. **personal shared store**
2. **project shared store**
3. **host-local overlays** for both personal and project memory

This stays close to Claude's user and project split while adding a clean separation for machine-bound facts.

### Backend strategy
Use a **pluggable backend design**, but ship only a **filesystem/shared-directory backend** in v1.

### Project identity
Project identity resolves in this order:

1. manual override
2. persisted mapping from the current project fingerprint to a stable project id
3. normalized git remote identity as the default fingerprint source
4. cwd fallback as the last-resort fingerprint source when no git identity exists

A durable **agent-generated stable project id** is created only when no persisted mapping exists yet, then stored and reused so the id remains stable across sessions and hosts.

### Activation
The package is **always-on globally**. Project-scoped memory only becomes active once the project is trusted.

### Approval model
Memory writes are **fully automatic**. The package should still be conservative: when confidence is low, it skips saving rather than write bad memory.

## Claude-Compatible Storage Model

Each store uses Claude-compatible files:

- one markdown file per memory fact
- one `MEMORY.md` index file per store
- one-line index entries in `MEMORY.md`, using the Claude-style shape `- [Title](file.md) — hook`
- body cross-linking through wikilinks such as `[[other-memory]]`

### Core memory file format

```markdown
---
name: <short-kebab-case-slug>
description: <one-line summary used for relevance during recall>
metadata:
  type: user | feedback | project | reference
  # pi-specific extension fields may appear here
---

<the fact itself>
```

### Memory types

- `user`: who the user is, how they work, stable preferences, expertise
- `feedback`: guidance about how the assistant should work, including corrections and confirmed successful approaches; includes the why and how to apply it
- `project`: ongoing work, decisions, constraints, and durable project facts not trivially derivable from code or git history; relative dates must be normalized to absolute dates
- `reference`: external resources, dashboards, URLs, issue trackers, and similar pointers

### pi-specific metadata extension

Claude-compatible core stays intact, but `metadata` may include pi-only fields such as:

- `scope`: `personal` | `project`
- `portability`: `shared` | `host-local`
- `projectId`
- `hostId`
- `hostname`
- `createdAt`
- `updatedAt`
- `source`
- `supersedes`
- `supersededBy`
- `archivedAt`

These fields support automation, portability, and observability without changing the core Claude-compatible file shape.

## Store Layout

v1 store layout should separate shared memory from host-local overlays while keeping each store Claude-like.

### Shared portable stores

```text
<sharedRoot>/
  personal/
    MEMORY.md
    *.md
    .pi-store.json
    .archive/
  projects/
    <projectId>/
      MEMORY.md
      *.md
      .pi-store.json
      .archive/
```

### Host-local overlays

```text
${PI_CODING_AGENT_DIR}/pi-agent-memory/
  hosts/
    <hostId>/
      personal/
        MEMORY.md
        *.md
        .pi-store.json
        .archive/
      projects/
        <projectId>/
          MEMORY.md
          *.md
          .pi-store.json
          .archive/
  registry/
    projects.json
```

### Store metadata

Each store includes a hidden `.pi-store.json` file for:

- schema version
- scope and portability
- project id and host id when relevant
- last dream time
- last maintenance time
- backend metadata
- archive bookkeeping

This keeps automation state out of `MEMORY.md` and out of individual memory bodies.

## Configuration Model

Use package-specific config files, deep-merged like pi itself:

- global: `${PI_CODING_AGENT_DIR}/pi-agent-memory.json`
- project: `./.pi/pi-agent-memory.json`

Global config is the default because the package is always-on globally. Project config can override things like project id, shared root selection, per-project store behavior, or model chains.

If `sharedRoot` is unset, the package should fall back to a local path under `${PI_CODING_AGENT_DIR}/pi-agent-memory/shared-fallback/` so the system still functions immediately. In that mode, `/memory:status` should clearly report that the shared layer is currently local-only rather than cross-host portable.

### Key config areas

- backend selection and shared root path
- host identity overrides
- project identity overrides
- dream thresholds and cadence
- per-action model chains
- recall limits and injection caps
- archive and retention policy
- command/UI verbosity controls

### Model chain syntax

Per-action model configuration uses ordered lists of:

`provider/model[:thinkingLevel]`

Examples:

- `anthropic/claude-sonnet-4.5:medium`
- `google/gemini-2.5-flash`
- `openai/gpt-5-mini:low`

## Architecture

`pi-agent-memory` should ship as a **pi package** with one primary always-on extension and a set of internal services.

### Major components

1. **Config Manager**
   - loads and deep-merges global and project config
   - resolves effective runtime settings

2. **Identity Service**
   - resolves host id
   - resolves project fingerprint and stable project id
   - maintains the project registry

3. **Backend Layer**
   - defines the `MemoryBackend` interface
   - ships the filesystem/shared-directory backend in v1
   - exposes store-level read, write, list, move-to-archive, and reindex primitives

4. **Store Manager**
   - discovers active shared and host-local stores
   - enforces trust gating for project stores
   - tracks store health and availability

5. **Recall Engine**
   - loads `MEMORY.md` indexes
   - selects relevant memories per turn
   - reads memory bodies
   - synthesizes a bounded reminder block for injection

6. **Persistence Engine**
   - extracts candidate memories from recent interaction
   - classifies type, scope, and portability
   - deduplicates or merges against existing memory
   - creates, updates, supersedes, archives, or skips

7. **Maintenance Engine**
   - performs lightweight deterministic maintenance continuously
   - runs scheduled full dream passes
   - repairs index drift and archive state

8. **Model Router**
   - resolves model chains per action
   - attempts fallbacks in order
   - logs chosen model and fallback reason
   - falls back to the current session model as the final safety net

9. **Command and Status Surface**
   - exposes `/memory:*` commands
   - provides lightweight inspection/debug information
   - surfaces health and fallback signals

## Session-Time Recall Design

Recall should stay close to Claude's two-stage model.

### Stage 1: always load indexes

At session startup or when project identity changes, the extension reads the active `MEMORY.md` files for:

- personal shared store
- personal host-local overlay
- project shared store, when trusted and available
- project host-local overlay, when trusted and available

This gives the extension a cheap table of contents without loading all memory bodies into context.

### Stage 2: selective full-memory recall

On each user turn:

1. select candidate memories from the active indexes
2. read a bounded set of matching memory files
3. synthesize them into a short actionable reminder block
4. inject that block as transient context for the turn

### Recall policy

- shared memories are preferred over host-local memories
- host-local memories are only included when clearly relevant
- recalled memories are treated as **background context to verify**, not blind truth
- total recalled memory per turn is bounded
- the reminder should be concise and grouped by source

### Injection structure

Injected recall should be clearly separated:

- `Shared memory`
- `Host-local memory (<hostname>)`

This makes portability boundaries obvious and reduces the risk of accidentally applying local-only facts elsewhere.

### Trust gating

Because the package is always-on globally, project-scoped stores must not activate before project trust is resolved. Before trust, only personal stores are available.

## Automatic Persistence Design

Writes are fully automatic, but they should be **conservative and low-noise**.

### Write pipeline

After relevant turns, the extension runs a persistence pipeline:

1. extract candidate memories from recent interaction
2. classify each candidate by:
   - memory type
   - `personal` vs `project`
   - `shared` vs `host-local`
3. compare against existing memory for dedupe and merge decisions
4. apply one action:
   - create new memory
   - update existing memory
   - supersede older memory
   - archive or suppress stale memory
   - skip

### What to optimize for

The package should aggressively preserve:

- explicit user preferences
- confirmed working conventions
- important decisions and their rationale
- project constraints not trivially derivable from code or git history
- durable repo or project facts that reduce future re-discovery
- external references worth reusing later

### What to avoid saving

The package should usually skip:

- secrets, credentials, and sensitive tokens
- transient conversation-only details
- raw tool output with no durable value
- code structure or facts easily re-derived from the repository
- old fixes or git history already recorded elsewhere
- low-confidence preference guesses

### Portability routing

Default target is shared memory. Route to host-local overlay only when a fact is clearly machine-bound, for example:

- localhost services and ports
- host-specific absolute paths
- machine-specific credentials setup
- device-specific tooling differences
- setup details explicitly tied to one hostname

### Archive strategy

v1 should prefer **soft deletion** over hard deletion:

- active stale memories are removed from normal recall
- superseded or pruned memories move to `.archive/`
- `MEMORY.md` only indexes active memories

This gives safe automation while keeping file-based inspectability.

## Continuous Maintenance and Dream Design

v1 uses a hybrid maintenance strategy.

### Lightweight continuous maintenance

After normal memory writes and updates, the extension runs cheap deterministic maintenance:

- keep `MEMORY.md` synchronized
- merge obvious duplicates
- update timestamps and provenance
- suppress clearly superseded entries
- enforce size and formatting invariants

This should avoid unnecessary LLM use.

### Scheduled full dream passes

A heavier **dream** workflow runs periodically or when thresholds are crossed.

### Dream inputs

A full dream should inspect:

- active memory files
- active `MEMORY.md` indexes
- recent pi session transcripts and relevant session artifacts
- current repository reality when checking project memories
- current instruction files when they materially affect memory validity

### Dream phases

1. **Orient**
   - read active stores, indexes, and recent state
2. **Gather signal**
   - inspect recent sessions and new memory activity
3. **Consolidate**
   - merge near-duplicates
   - convert relative dates to absolute facts
   - update durable project knowledge
4. **Prune**
   - archive stale, contradictory, or overly verbose memories
   - keep indexes compact and selective
5. **Report**
   - record what changed and why

### Dream triggers

Dream scheduling should use policy, not just cron. Candidate triggers include:

- elapsed time since the last dream
- number of sessions since the last dream
- number of memory mutations since the last dream
- index bloat or duplicate pressure
- explicit `/memory:dream` invocation

### Promotion rule

v1 must **not** automatically promote host-local memory into shared memory. Promotion requires future explicit design work.

## Model Routing Design

Memory-related LLM work uses **per-action model chains**.

### Action buckets

At minimum, v1 should support separate chains for:

- recall selection
- recall synthesis
- save extraction and classification
- merge and dedupe decisions
- dream consolidation
- staleness verification and reconciliation

### Resolution order

For each action:

1. attempt configured models in order
2. skip unavailable or failing entries and continue down the chain
3. use the current session model as the implicit final fallback

### Deterministic-first rule

Not every action should require an LLM.

Deterministic code should handle:

- file and index synchronization
- obvious duplicate checks
- archive moves
- metadata updates
- simple structural repairs

LLM judgment is reserved for ambiguity-heavy steps where semantic interpretation matters.

### Observability

Every LLM-backed action should record:

- action name
- attempted chain
- chosen model
- fallback reason when relevant
- whether the session model was used as the last resort

## Commands and Control Surface

All commands live under `/memory:*`.

### v1 commands

- `/memory:status`
  - show active stores, host id, project id, backend state, last dream time, and model routing summary
- `/memory:inspect`
  - show active and recently used memories grouped by store
- `/memory:search <query>`
  - search memory indexes and memory bodies
- `/memory:recall-debug`
  - show recall candidates, selected memories, suppressed memories, and the final injected reminder for debugging
- `/memory:dream`
  - force a full dream pass for active stores
- `/memory:reindex`
  - rebuild `MEMORY.md` from active files and repair broken entries
- `/memory:prune`
  - run maintenance and pruning without a full dream
- `/memory:project-id`
  - show identity inputs, overrides, and the resolved stable project id
- `/memory:models`
  - show effective per-action model chains and current resolvability
- `/memory:config`
  - show effective merged config and config provenance

### UX principle

The package should be automatic by default but never opaque:

- memory files remain plain files
- major automated actions are logged
- active memory state is inspectable
- debug tools exist for recall and routing behavior

## Error Handling and Degradation

### Shared backend unavailable

If the shared root is unavailable or misconfigured:

- host-local overlays continue to work
- the package may continue using the local fallback shared path if configured to do so
- shared stores are marked degraded or local-only, depending on the failure mode
- the package reports the issue through status and logs
- no silent destructive repair is attempted

### Model chain failures

If a configured model is unavailable, unauthorized, or incompatible:

- fall through to the next configured model
- eventually fall back to the session model
- record the fallback path in logs/debug output

### Memory inconsistency

If files and `MEMORY.md` drift apart:

- lightweight maintenance may self-heal small inconsistencies
- `/memory:reindex` can rebuild the index deterministically
- archive state remains separate from active index state

### Dream failures

If a dream pass fails:

- existing active memories remain intact
- partial destructive cleanup is avoided
- failure is recorded for visibility
- future scheduled or manual dreams may retry

### Safety rule

When the system is uncertain whether a candidate memory is durable, portable, or correctly classified, it should prefer **skip** over a bad save.

## Data Flow Summary

### Session startup

1. load merged config
2. resolve host id
3. resolve trust and project identity
4. discover active stores
5. read active `MEMORY.md` indexes
6. prepare recall state for the session

### Per-turn recall flow

1. user turn begins
2. recall engine selects relevant memories from indexes
3. read selected files
4. synthesize reminder
5. inject reminder into context

### Per-turn persistence flow

1. turn completes
2. extract candidate memories from recent interaction
3. classify and route by scope and portability
4. dedupe or merge with existing memory
5. create, update, supersede, archive, or skip
6. synchronize `MEMORY.md`
7. run lightweight maintenance

### Dream flow

1. trigger fires
2. orient on active stores and recent state
3. gather recent signal from session artifacts and memory activity
4. consolidate and prune
5. rebuild or refine indexes
6. write dream report and timestamps

## Testing Strategy

### Unit tests

- config parsing and deep-merge behavior
- model chain parsing for `provider/model[:thinkingLevel]`
- git remote normalization and project identity resolution
- store path resolution and trust gating
- `MEMORY.md` parsing and rendering
- archive and supersession bookkeeping
- host-local versus shared routing decisions

### Fixture tests

- Claude-compatible memory files parse cleanly
- pi-extended metadata remains backward-compatible with the core format
- reindex round-trips preserve valid active entries

### Recall tests

- index-only startup state
- candidate selection bounds
- shared memory preferred over host-local memory
- clearly non-portable memory stays labeled and separated
- `/memory:recall-debug` exposes the exact decision path

### Persistence tests

- preference capture
- decision capture
- durable project fact capture
- skip behavior for low-confidence or derivable facts
- update existing memory instead of creating duplicates
- soft-delete/archive for superseded memory

### Dream tests

- threshold-triggered dream scheduling
- duplicate consolidation
- stale-memory pruning
- absolute date normalization
- `MEMORY.md` remains compact and index-shaped

### Integration tests

- always-on global package behavior
- project-trust gating
- command namespace wiring under `/memory:*`
- backend degradation behavior
- model fallback behavior through to the session model

## Risks and Mitigations

### Risk: automatic memory gets noisy
Mitigation: conservative skip behavior, deterministic dedupe, bounded recall, and dream pruning.

### Risk: host-local facts leak into shared memory
Mitigation: explicit portability classification, separate store layout, labeled recall sections, and no automatic promotion in v1.

### Risk: project identity changes across hosts
Mitigation: persisted stable project ids backed by normalized remote identity plus manual override support.

### Risk: model routing becomes brittle
Mitigation: per-action fallback chains, deterministic-first execution, and implicit fallback to the session model.

### Risk: always-on global activation surprises users
Mitigation: strong inspection surface via `/memory:*`, explicit status reporting, plain-file storage, and trust gating for project memory.

## Final v1 Position

`pi-agent-memory` should feel like Claude-style memory from the user's perspective, but be implemented as a pi-native package with:

- Claude-compatible memory files and indexes
- portable shared stores plus host-local overlays
- automatic recall, persistence, maintenance, and dream behavior
- explicit model routing per memory action
- inspectable commands and debug surfaces
- no hidden backend magic beyond plain files and documented metadata
