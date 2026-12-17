# Mobile Agent Swarm System

> Status: implemented on branch `feat/m2-agent-swarm` (baseline `cce5bf99ec`). Runtime execution,
> typecheck, and Jest execution remain skipped under this slice's static-only authorization; see
> [Skipped Checks](#skipped-checks).

Cherry Studio Mobile's **Agent Swarm** system brings Antigravity's multi-agent Swarm paradigm to
mobile conversations while reusing Cherry Mobile's single durable execution engine
([`PiDurableAgentRuntime`](../../../src/backend/ai/agent/runtime/pi/PiDurableAgentRuntime.ts) and
[`SubagentCoordinator`](../../../src/backend/ai/agent/host/SubagentCoordinator.ts)). There is no
second LLM runtime and no duplicated provider or approval stack.

## 1. Concept Mapping from Antigravity Swarm

| Antigravity Swarm Concept | Cherry Mobile Swarm Equivalent | Owning Layer |
| --- | --- | --- |
| Coordinator | Active conversation's Agent running in the user-visible `agent_session` (`parentSessionId`), registered on the roster as `coordinator`. Each conversation owns **at most 1 persistent Swarm** (`SwarmService.createSwarm` resumes any existing conversation Swarm via `resumeSwarmRun`, and `DurableAgentHost` injects `## Active Conversation Swarm` into non-delegated turns so follow-ups continue inside the same Swarm by default). | `DurableAgentHost` + `src/shared/swarm` |
| Named Worker (`add`) | Private child `agent_session` (`owner_session_id = parentSessionId`) dispatched through `SubagentCoordinator`, tracked as a named `SwarmMember`. | `src/shared/swarm` + `SwarmService` + `SubagentCoordinator` |
| Homogeneous (`n`) / Sharded (`tasks`) Spawn | `swarm_spawn` expands `baseName` into `baseName-1..baseName-k` (each validated to `<= 24` chars, `[a-z0-9][a-z0-9_-]*`) and dispatches independent child runs in parallel. | `src/shared/swarm` (`expandSpawnNames`) + `SwarmService` |
| Fresh vs. Fork Context | `contextMode: 'fresh' \| 'fork'` maps to `SubagentCommand.fork` (`false` for fresh, `true` for parent branch history inheritance). | `src/shared/swarm` + `SwarmService` + `SubagentCoordinator` |
| Model Pinning | Per-worker `modelId` resolved through `MobileAgentHostPorts.resolveSubagentModel` (with fork preserving parent model per existing subagent invariant). | `SwarmService` + `SubagentCoordinator` |
| Shared Message Board (`read_board`, `post_message`) | Ordered public `SwarmBoardMessage` feed with monotonic `seq` cursors, bounded ring retention (`maxBoardHistory`), `@mention` / `@all` routing, `[done]` / `[blocked]` markers, and `SwarmArtifactRef` handoffs stored in per-swarm JSON snapshots under `profileRoot()/swarms/` (zero SQLite DB migration). | `src/shared/swarm` + `FileSwarmStore` |
| Wake-on-Mention (`swarm_wait`) | Posting `@<worker>`, `@<group-prefix>`, or `@all` transitions targeted `waiting` or `done` workers back to `working` and dispatches follow-up instructions to their existing private subagent session. | `src/shared/swarm` (`resolveWakeTargets`) + `SwarmService` |
| Permanent Kill (`kill`) | `swarm_stop` (worker or full swarm) transitions targeted member(s) to terminal `stopped` and cancels their active `SubagentCoordinator` run. Stopped workers cannot be revived; spawn a new name instead. | `src/shared/swarm` + `SwarmService` |
| Centralized User Decisions | Pending tool approvals and `ask_user_question` prompts from any worker session project into a single FIFO `Waiting for you` queue attributed to the exact `@workerName`, surfaced in the existing `LocalInteractionHost` dock. | `src/shared/swarm` + `SwarmService` + `LocalInteractionHost` |
| Replay & Audit Engine | Pure deterministic timeline (`buildSwarmReplayTimeline`), point-in-time Stage snapshot reconstruction (`reconstructSwarmSnapshotAt`), and structured audit/deliverables ledger (`selectSwarmAuditReport`), strictly decoupled from UI skins. | `src/shared/swarm/replay.ts` |
| Preset Orchestration Templates | Three built-in templates (`deep-research-synthesis`, `red-blue-review`, `parallel-blind-opinions`) surfaced via `/swarm` and the composer tools menu confirmation card. | `src/shared/swarm` + `src/frontend/features/chat/swarm` |

## 2. Module and Layer Boundaries

Per `docs/references/code-organization.md` ("Choose The Narrowest Owner"), Agent Swarm is an
app-local multi-agent orchestration module rather than a standalone WebView runtime or cross-platform
library, so its pure reducer and contracts live in `src/shared/swarm/` instead of a new `packages/*`
workspace package (zero edits to root `package.json`, `tsconfig.json`, or `jest.config.js`).

```text
src/shared/swarm/ (@/shared/swarm)  ── Layer 1: Pure Logic / Replay / Audit Engine
  Pure TypeScript: domain types, name/mention/marker parsers, state machine & invariants,
  preset templates, Capsule/Overview/Roster/Board/Approval selectors, and Replay & Audit engine
  (`buildSwarmReplayTimeline`, `reconstructSwarmSnapshotAt`, `selectSwarmAuditReport`).
  Zero React, React Native, Expo, Drizzle, Pi, backend, or frontend imports.
         ▲
         │ imported by shared, backend, and frontend
         │
src/shared/contracts/swarm.ts
  SwarmModule protocol contract exposed on Backend['swarm'].
         ▲
         │
┌────────┴────────────────────────────────────────────────────────────────┐
│ Backend (Zero SQLite Schema / Migration Changes)                        │
│                                                                         │
│ src/backend/services/swarm/                                             │
│   FileSwarmStore (profile-scoped snapshots, serialized writes,         │
│   backup recovery, bounded board history), MemorySwarmStore,           │
│   SwarmService.                                                        │
│   Receives `SwarmWorkerExecutor` port via injection (never imports      │
│   `src/backend/ai/*` or `src/backend/data/db/*`).                       │
│         ▲                                                               │
│ src/backend/ai/agent/tools/swarm/ + DurableAgentHost                    │
│   6 built-in tools (`swarm_create`, `swarm_spawn`, `swarm_post`,        │
│   `swarm_status`, `swarm_complete`, `swarm_stop`) and the thin          │
│   `SwarmWorkerExecutor` bridge over `SubagentCoordinator`.              │
└─────────────────────────────────────────────────────────────────────────┘
         ▲
         │ useBackendModule('swarm')
         │
┌────────┴────────────────────────────────────────────────────────────────┐
│ Frontend — Strict Headless Controller vs. Swappable Presentational UI   │
│                                                                         │
│ Layer 2 (Headless Controllers & Shared Hooks — zero JSX / zero styling) │
│   src/frontend/hooks/swarm/                                             │
│     `useSessionSwarms` (TanStack Query + subscription),                 │
│     `useSwarmPlaybackTimer` (shared `useEffect` + `useEffectEvent`      │
│     interval driver so feature controllers remain effect/timer-free).   │
│   src/frontend/features/chat/swarm/controller/                          │
│     `useSwarmReplayController` (seek/play/pause/1x-2x/live/selection),  │
│     `useSwarmWorkbenchController` (tabs/filters/@mention/stop/post).    │
│   src/frontend/features/chat/swarm/swarmAvatarPreset.ts                 │
│     `resolveSwarmAvatarRenderMode` (Hybrid CherryIpAvatar policy).      │
│         ▲                                                               │
│ Layer 3 (Swappable Presentational UI — zero store / zero replay math)   │
│   packages/ui/src/components/swarm/                                     │
│     `Swarm.StageView` (Honeycomb SVG topology + 44-bar pulse + live     │
│     handoff feed), `Swarm.BoardView` (Group Chat stream),               │
│     `Swarm.BoardDock` (floating progress dock), `Swarm.AuditView`       │
│     (Task & Deliverables board), `Swarm.Capsule`, `Swarm.AvatarStack`,  │
│     `Swarm.DecisionBanner`, `Swarm.LaunchCard` over monochrome tokens.  │
│   src/frontend/features/chat/swarm/SwarmWorkbenchSheet.tsx              │
│     Razor-thin shell binding Layer 2 controllers to Layer 3 views.      │
│   `SwarmProvider`, `SwarmCapsuleCard`, `SwarmDecisionBannerOverlay`,    │
│   `SwarmLaunchSheet`, `/swarm` parser.                                  │
└─────────────────────────────────────────────────────────────────────────┘
```

### Explicit Non-Goals
- No cross-device phone-relay networking in this slice.
- No modifications to `packages/universal` (frozen inventory).
- No second LLM execution loop or duplicate provider/approval stack.

## 3. State Machines and Execution Flow

### Swarm Run Lifecycle

```mermaid
stateDiagram-v2
  [*] --> active: swarm_create (1 per conversation)
  active --> completed: swarm_complete (coordinator)
  active --> stopped: swarm_stop (coordinator / user)
  active --> failed: unrecoverable failure / restart reconciliation
  completed --> active: resumeSwarmRun / follow-up create, spawn, or post
  stopped --> active: resumeSwarmRun / follow-up create, spawn, or post
  failed --> active: resumeSwarmRun / follow-up create, spawn, or post
```

### Member Lifecycle (`coordinator` and named `worker`)

```mermaid
stateDiagram-v2
  [*] --> working: spawn / create
  working --> waiting: round settled, awaiting @mention
  working --> blocked: pending approval/question OR [blocked] marker
  working --> done: [done] marker OR worker completion
  working --> stopped: swarm_stop / teardown

  waiting --> working: woken by @mention / @all
  waiting --> blocked: decision registered
  waiting --> done: marked done
  waiting --> stopped: swarm_stop / teardown

  blocked --> working: all pending decisions resolved OR @mention unblock
  blocked --> waiting: released to idle
  blocked --> done: resolved and finished
  blocked --> stopped: swarm_stop / teardown

  done --> working: coordinator re-assigns via @mention
  done --> stopped: swarm_stop / teardown

  stopped --> [*]: terminal (never revived; spawn a new name)
```

### Coordination and Centralized Decision Flow

```mermaid
sequenceDiagram
  participant User
  participant ChatUI as ChatScreen / SwarmUI
  participant Host as DurableAgentHost (Coordinator)
  participant Swarm as SwarmService + FileSwarmStore
  participant Sub as SubagentCoordinator (PiDurable)

  User->>ChatUI: /swarm <goal> or Composer Tools -> Agent Swarm
  ChatUI->>User: Pre-launch SwarmLaunchSheet (template + roster preview)
  User->>ChatUI: Confirm Launch Swarm
  ChatUI->>Host: Submit structured Swarm orchestration turn
  Host->>Swarm: swarm_create(title, goal, templateId)
  Host->>Swarm: swarm_spawn(name, brief, n/tasks, contextMode, model)
  Swarm->>Swarm: Persist roster + public @brief board post
  Swarm->>Sub: Dispatch child session(s) on PiDurableAgentRuntime
  Host-->>Swarm: Worker, answer and approval or question request IDs
  Swarm->>ChatUI: Notify subscribers (member=blocked, pendingDecision queued)
  ChatUI->>User: Centralized Waiting-for-you dock attributed to @worker
  User->>Host: Approve / Answer decision on worker session
  Host-->>Swarm: Confirmed decision outcome
  Sub-->>Swarm: Completed worker report and artifacts
  Swarm->>Swarm: Record board update / artifacts, transition member -> done
  Host->>Swarm: swarm_complete(summary)
  Swarm->>ChatUI: Notify subscribers (run=completed, capsule settled)
```

## 4. Tool and Board Contracts

### Agent Tools (`src/backend/ai/agent/tools/swarm/`)

| Tool | Caller Scope | Effect | Parameters | Behavior |
| --- | --- | --- | --- | --- |
| `swarm_create` | Coordinator only | write | `title`, `goal`, `templateId?`, `maxBoardHistory?` | Initializes a new `active` Swarm bound to `parentSessionId` with `coordinator` on the roster. |
| `swarm_spawn` | Coordinator or Worker (helpers) | write | `swarmId`, `name`, `brief`, `n?`, `tasks?`, `contextMode?` (`fresh`\|`fork`), `model?` | Validates worker name(s), enforces uniqueness & `<= 24` char limit, posts public `@<name> <brief>` on the board, and executes each worker on `SubagentCoordinator` (using the parent conversation's `originMessageId` for both coordinator and helper spawns). |
| `swarm_post` | Coordinator & Workers | write | `swarmId`, `text`, `artifacts?`, `readSince?` | Appends a monotonic `#seq` post, parses `@mentions`/`@all` and `[done]`/`[blocked]` markers, wakes targeted `waiting` or `done` workers, enforces bounded history, and optionally returns newer posts since `readSince`. |
| `swarm_status` | Coordinator & Workers | read | `swarmId`, `since?`, `seqs?`, `limit?` | Returns projected overview, roster states, pending decisions, and board slice without mutating state. |
| `swarm_complete` | Coordinator only | write | `swarmId`, `summary`, `artifacts?` | Records final coordinator synthesis on the board, transitions run to `completed`, cancels remaining pending decisions (parking idle workers with no pending decision), stops live executions even after an early `[done]`, and keeps `waiting`/`done` workers parked for follow-up. |
| `swarm_stop` | Coordinator, Worker (own helpers), or User | write | `swarmId`, `memberName?`, `reason?` | Stops one named worker (enforcing ownership and anti-cycle invariants) or stops the entire Swarm and tears down all active worker runs. |

### Naming, Addressing, and Board Rules
- **Worker names**: lowercase `^[a-z0-9][a-z0-9_-]{0,23}$`, excluding `user`, `all`, `coordinator`, and `coordinator-*`.
- **Sharded / Homogeneous expansion**: `n > 1` or `tasks.length > 0` creates `<name>-1 .. <name>-<k>`; every expanded name is validated before any mutation commits.
- **Mentions**: `@name` wakes an exact member; `@group` wakes `<group>-*` members when no exact member named `group` exists; `@all` wakes idle `waiting` and `done` workers. Email-like tokens (`user@example.com`) are ignored.
- **Markers**: `[done]` sets a non-coordinator author to `done` (unless `[blocked]` is also present); `[blocked]` sets the author to `blocked`.
- **Bounded history**: `maxBoardHistory` defaults to `200` (clamped to `[20, 1000]`). Trimming drops oldest rows while preserving monotonic `seq` values (`nextSeq` never decrements).

## 5. Invariants and Failure / Interruption Recovery

1. **No cyclic kills & strict ownership**:
   - Coordinator and user calls must match the parent conversation. Worker calls must also match the Swarm, member, child session and answer bound by the host.
   - A worker may only stop helpers whose `ownerName` equals that worker's name (or descendants strictly owned by it).
   - A worker can never stop `coordinator`, itself, or an ancestor in its ownership chain.
   - Only `coordinator` or `user` may stop an arbitrary worker or stop the entire Swarm.
2. **Non-revivable stopped workers**:
   - Once a member enters `stopped`, transitions out of `stopped` are rejected; spawning a fresh name creates a new roster entry.
3. **Serialized mutations**:
   - `SwarmService` serializes all mutations per `swarmId` through an in-memory promise chain before persisting through `FileSwarmStore` (`<swarmId>.json.tmp` + `move`), preventing interleaved `seq` numbers or lost roster updates across parallel workers.
4. **Zero-DB-migration file snapshot persistence & session-delete cleanup**:
   - `FileSwarmStore` keeps one snapshot at `profileRoot()/swarms/<swarmId>.json` until parent deletion. The 5 MiB UTF-8 read/write limit trims the oldest board posts first. Before replacing the primary, the store moves a valid previous snapshot to `.bak`. A missing or corrupt primary can recover from this backup. Failed writes propagate to the caller before subscribers see the new state.
   - Core `cherry.db` schema and SQLite migrations remain completely untouched (`0` DDL changes).
   - Deleting a parent Session calls `SwarmService.stopSwarmsForSession` before trashing and `SwarmService.deleteSwarmsForSession` after retiring the trashed conversation, tearing down owned worker runs and removing the session's snapshot files cleanly.
5. **Process restart & suspend/resume recovery**:
   - On startup or resume, the host checks child ownership and live turns before publishing an interrupted Swarm as stopped. Active worker turns are aborted and outstanding decisions cancelled. Idle workers remain available for follow-up.
   - Swarm snapshots retain the original spawn call and parent message references. Resumption checks them against the child session owner, spawn call, current parent branch and last answer. The host checks delegation permissions and standard mode again before dispatch.
   - `suspendInternal()` and `closeGeneration()` detach the executor alongside `SubagentCoordinator.suspend()`, and `stopMember` aborts per-`(swarmId, memberName)` `AbortController`s even before `onSessionBound` commits.
6. **Centralized approval & question queue**:
   - The host supplies request IDs and actual outcomes for approvals and questions. The Workbench focuses the selected worker, answer and request in the interaction dock.
   - An execution remains active until its turn settles, even after a `[done]` post. Mentions skip active workers and pending decisions. Automatic reports never dispatch work.
   - `LocalInteractionHost` keeps the existing single bottom decision card while surfacing `Swarm.DecisionBanner` attributing the active prompt to `@workerName`, showing queued pending count, and offering one-tap entry to the Swarm Workbench.

## 6. Strict 3-Layer Separation, Hybrid Avatar Policy & Mobile UI Contract

All visual surfaces live in `packages/ui/src/components/swarm/` and strictly follow
[`DESIGN.md`](../../../DESIGN.md). The Swarm Workbench enforces a strict 3-layer separation so
visual themes, motion skins, or Stage layouts can be swapped independently without touching
replay math, audit aggregation, or controller hooks:

1. **Layer 1 — Pure Replay & Audit Engine (`src/shared/swarm/replay.ts`)**:
   - Zero React/RN/Expo imports.
   - `buildSwarmReplayTimeline(run, bucketCount = 44)` derives deterministic `SwarmReplayEvent`s,
     normalized 44-bucket density weights, and key milestones (`brief`, `handoff`, `decision_*`,
     `completed`/`failed`/`stopped`).
   - `reconstructSwarmSnapshotAt(run, atSeq: number | null)` reconstructs point-in-time Stage
     snapshots (`mode: 'live' | 'replay'`, `activeDelivery`, per-member status/progress/sender/recipient,
     visible messages, pending decisions) and enforces **at most one `isSpotlight` member** (`0` when
     live and settled, honoring `Rest = Silent`).
   - `selectSwarmAuditReport(run)` builds the structured goal, member contribution ledger, full
     decision trail (`pending | resolved | cancelled`), and deliverables ledger.
2. **Layer 2 — Headless Controllers & Hybrid `CherryIpAvatar` Policy**:
   - `src/frontend/features/chat/swarm/controller/useSwarmReplayController.ts` owns playhead
     scrubbing, play/pause, `1x`/`2x` rate toggle, jump-to-live, and member selection, delegating
     intervals to `src/frontend/hooks/swarm/useSwarmPlaybackTimer.ts` (`useEffect` + `useEffectEvent`)
     so `src/frontend/features/**` stays completely free of `useEffect` and raw timers.
   - `src/frontend/features/chat/swarm/controller/useSwarmWorkbenchController.ts` owns tab state,
     board filter state (`all | done | blocked | member:<name>`), quick `@mention` draft insertion,
     expandable post metadata disclosure, and `useAsyncAction` Stop/Post mutations.
   - **Hybrid `CherryIpAvatar` Performance Policy (`resolveSwarmAvatarRenderMode`)**:
     At most **one** active spotlight member (`status === 'working' || status === 'blocked'`) on
     the `stage` placement renders with `animated: true`. Every non-spotlight Stage tile, settled
     member, Board row, Audit ledger row, Capsule stack avatar, Dock banner avatar, and Launch
     preview renders with `animated: false` while still displaying live semantic `CherryIpState`
     expressions (`running`, `paused`, `success`, `sleeping`, `idle`).
3. **Layer 3 — Swappable Presentational UI (`packages/ui/src/components/swarm/` & razor-thin shell)**:
   - **Monochrome-first tokens**: Zero hardcoded colors; semantic tokens only (`bg-card`,
     `bg-secondary`, `border-border`, `border-border-subtle`, `border-border-strong`,
     `text-foreground`, `text-muted-foreground`, `bg-warning`, `text-link`). Status always pairs
     icon/text cues with color (`Rest = Silent`).
   - **Compact Floating Capsule (`Swarm.Capsule` + `SwarmCapsuleCard`)**: Single-row `rounded-full`
     monochrome capsule (`20px` overlapping static `AgentAvatar`s up to 3 + concise title +
     `tabular-nums` `done/total` counter + quiet `ActivityDot`/status mark + chevron) with a flush
     `2px` bottom progress hairline clipped inside `overflow-hidden` while active. Expands to
     `rounded-2xl` with a crisp 2nd line only when a member is genuinely `blocked` awaiting user
     decision.
   - **3 Swappable Honeycomb / Group-Chat / Task-Board Workbench Views (`SwarmWorkbenchSheet`)**:
     CherryUI `BottomSheet` (`size="large"`) with CherryUI segmented `Tabs`
     (**`Stage`** | **`Board`** | **`Audit`**):
     - `Swarm.StageView` + internal `SwarmHoneycombCanvas`: airy `react-native-svg` + `useThemeColor`
       honeycomb topology stage (faint hexagonal lattice, rounded-hexagon member tiles with corner
       status dots and single-spotlight hybrid avatar, curved bezier cables + dashed sender →
       recipient handoff arc, floating cluster/handoff pill, compact focus strip) with **60fps
       UI-thread `react-native-reanimated` playback animations**: traveling glowing handoff packet
       (halo + core dot evaluated along the exact quadratic Bezier `B(t) = (1-t)²P0 + 2(1-t)tPc + t²P1`),
       synchronized recipient arrival pulse ring (`t > 0.72`), flowing dashed cable offset, and
       spotlight breathing halo — strictly gated by `animate={open && activeTab === 'stage'}`,
       `useLiveReducedMotion`, and `Rest = Silent` (`cancelAnimation` when idle/settled/hidden;
       tapping any `Activity` handoff row fires a single finite flight pulse along that `#seq` edge).
       Below sit the scrubbable 44-bar activity pulse histogram (`pointerEvents="box-only"`,
       `min-h-11`, baseline dots for 0-density buckets, `Play/Pause`, `1x/2x`, `Live`), segmented
       pill progress card (`done/total` + tight member status rows), and tappable live handoff feed.
     - `Swarm.BoardView` + `Swarm.BoardDock`: ultra-clean Group Chat stream with quiet pill filters,
       right-aligned soft user bubbles (`bg-secondary`), left-aligned borderless agent speech cards
       (`bg-card`) with `@mention` links, automatic >160-char collapse disclosures (`Show full · N chars` /
       `Collapse`), artifact chips, expandable audit metadata, quick `@mention` steering chips, and a
       signature single-row floating `Swarm.BoardDock` (`status · done/total · mini segmented bar ·
       [Stop if live] · ⌃` jumping directly to `Audit`) above the rounded composer.
     - `Swarm.AuditView`: airy single-card Task & Deliverables Board (`bg-card rounded-2xl`) with
       segmented pill progress (`done/total`, zero heavy KPI stat boxes), Coordinator synthesis,
       hairline-divided member checklist rows with right-aligned static avatars, Decision trail, and
       Deliverables ledger.
   - **Message-List Inline Entry (`SwarmMessageCard` + `ChatMessageRow`) & 1:1 Composer Entry**:
     Assistant messages containing any `swarm_*` tool call part (`hasSwarmToolPart(message)`) render
     a quiet inline `SwarmMessageCard` (`Swarm.Capsule` `variant="inline"`) via `ChatMessage`'s
     `accessories` slot with zero overhead on non-Swarm rows; tapping opens the conversation's single
     Workbench on the Honeycomb `Stage` tab. In the composer, when the conversation already has a
     Swarm (`primarySwarm`), tapping `+ → Agent Swarm` or running bare `/swarm` opens the existing
     Workbench instead of creating a duplicate, and `/swarm <follow-up>` dispatches a continuation
     prompt targeting the existing `swarmId` (`buildSwarmContinuationPrompt`). When no Swarm exists
     yet, `/swarm` or `+ → Agent Swarm` opens `SwarmLaunchSheet` with the 3 preset templates.

## 7. Audit Checklist

- [x] Narrowest-owner placement honored: pure Swarm state machine & contracts live in `src/shared/swarm/` and `src/shared/contracts/swarm.ts` (zero new `packages/*` directory; root `package.json`, `tsconfig.json`, and `jest.config.js` untouched).
- [x] `src/shared/swarm/` has zero React, React Native, Expo, Drizzle, Pi, backend, or frontend imports (enforced in `oxlint.config.mts`).
- [x] `packages/universal` is untouched.
- [x] `src/backend/services/swarm` has zero imports from `src/backend/ai/*` (uses injected `SwarmWorkerExecutor` port).
- [x] Antigravity 1-Conversation = 1-Persistent-Swarm model enforced: `resumeSwarmRun` reactivates settled Swarms preserving monotonic `nextSeq`, board/artifact history, and intact `waiting`/`done` workers without reviving `stopped` workers; `completeSwarmRun` keeps `waiting`/`done` workers parked (including idle workers released from `blocked`) while stopping live turns; `SwarmService.createSwarm` reuses the existing conversation Swarm; `DurableAgentHost` injects cache-stable `## Active Conversation Swarm` (`swarmId` and `title` only, delegating live state to `swarm_status`) on non-delegated turns; inline `SwarmMessageCard` renders in Swarm assistant rows; 1:1 composer entry avoids duplicates.
- [x] 60fps UI-thread Reanimated Honeycomb playback (`SwarmHoneycombCanvas`) animates traveling quadratic-Bezier handoff packets, recipient arrival pulse rings, flowing dashed cables, and spotlight breathing halos with full `open && activeTab === 'stage'`, `useLiveReducedMotion`, and `Rest = Silent` `cancelAnimation` guards.
- [x] Zero SQLite schema / migration changes: `migrations/` and `src/backend/data/db/` are completely untouched; Swarm persistence uses `FileSwarmStore` (`profileRoot()/swarms/<swarmId>.json`) with recoverable writes, bounded board history, and session-delete cleanup.
- [x] All 6 tools (`swarm_create`, `swarm_spawn`, `swarm_post`, `swarm_status`, `swarm_complete`, `swarm_stop`) are registered in `BUILT_IN_TOOL_CAPABILITY_IDS`, `BUILT_IN_TOOL_DESCRIPTORS`, `BUILT_IN_TOOL_TITLE_KEYS`, `builtInToolSource.ts`, and `agentSystemPrompt.ts`.
- [x] All Swarm UI primitives live under `packages/ui/src/components/swarm/` (`kebab-case`, no hardcoded colors, no `export *`, documented in `docs/references/ui-capabilities.md`).
- [x] Strict 3-layer UI separation enforced: Layer 1 pure Replay & Audit engine (`src/shared/swarm/replay.ts`) → Layer 2 headless React controllers (`src/frontend/features/chat/swarm/controller/` + `src/frontend/hooks/swarm/useSwarmPlaybackTimer.ts` + `resolveSwarmAvatarRenderMode`) → Layer 3 swappable presentational views (`Swarm.StageView`, `Swarm.BoardView`, `Swarm.AuditView`) bound by razor-thin `SwarmWorkbenchSheet.tsx`.
- [x] Hybrid `CherryIpAvatar` Performance Policy enforced by `resolveSwarmAvatarRenderMode`: at most 1 active spotlight member on Stage renders `animated: true`; all other Stage, Board, Audit, Capsule, Dock, and Launch avatars render `animated: false` with semantic `CherryIpState`.
- [x] Product UI in `src/frontend/features/chat/swarm/` uses zero raw RN primitives, zero presentation props (`size` owned by CherryUI `Swarm.*` render slots), and zero direct `useEffect` / raw `setInterval` (subscription & playback timer hooks live in `src/frontend/hooks/swarm/`).
- [x] All 102 user-visible `chat.swarm.*` keys are translated across all 13 locale catalogs in `src/frontend/i18n/locales/*.json` with sorted keys, exact `{{...}}` placeholder parity, glossary compliance, 0 `[to be translated]`, and 0 unused keys.
- [x] Worker session binding is awaited inside `SubagentCoordinator.invoke` before child admission so child sessions resolve `workerContext` deterministically on turn 1, and Swarm dispatches omit `taskId` so `PiDurableRuntime` creates ownerless child conversations cleanly.
- [x] Unit & state-machine tests written for `src/shared/swarm` (including `replay.test.ts`), `src/backend/services/swarm` (including `FileSwarmStore.test.ts`), `src/backend/ai/agent/tools/swarm`, and `src/frontend/features/chat/swarm` (including `resolveSwarmAvatarRenderMode` policy tests), plus existing test updates in `builtInToolSource.test.ts`, `createAppBootstrapRuntime.test.ts`, and `ChatScreen.test.tsx`.
- [x] Static checks passed before commit: `npx oxlint` (0 warnings, 0 errors across all touched/new TS/TSX/MTS files), `npx oxfmt --check` (0 formatting diffs across all touched/new TS/TSX/MTS/JSON files), `git diff --check`, and purity/token/13-locale parity audits.

## 8. Skipped Checks

The following commands are intentionally skipped in this authoring turn per task authorization
guardrails (independent verifiers are also read-only) and are deferred to authorized CI / local test execution:
- `pnpm typecheck` / `tsc --noEmit`
- `pnpm test` / `jest` (including the new unit suites under `src/shared/swarm/__tests__/`, `src/backend/services/swarm/__tests__/`, `src/backend/ai/agent/tools/swarm/__tests__/`, and `src/frontend/features/chat/swarm/__tests__/`, plus updated `ChatScreen.test.tsx`, `builtInToolSource.test.ts`, and `createAppBootstrapRuntime.test.ts`)
- `pnpm check:changed`, `pnpm i18n:check`, `pnpm ui:check-boundaries`, `pnpm design:check`
- Native builds, Metro bundling, and simulator/device verification (light/dark/Reduce Motion visual QA).
