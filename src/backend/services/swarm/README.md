# Agent Swarm Service

Thin backend persistence and orchestration service over `@/shared/swarm` (`src/shared/swarm`).

## Ownership

- `FileSwarmStore` persists `SwarmRun` snapshots (including ordered `SwarmBoardMessage`
  history) under `profileRoot()/swarms/<swarmId>.json` without SQLite schema changes.
  Writes are serialized per Swarm and retain a validated `.bak`. The store trims older
  posts to fit the 5 MiB read/write limit and keeps the roster until parent deletion.
- `SwarmService` serializes per-swarm mutations, delegates all state transitions and invariants
  to `@/shared/swarm`, projects live worker approval/question waits into the
  centralized pending-decision queue, and drives worker execution through an injected
  `SwarmWorkerExecutor` port.
- Concrete Pi / `SubagentCoordinator` execution lives in `src/backend/ai/agent/host` and is
  injected at bootstrap composition (`createBackend.ts`) so `src/backend/services` never imports
  `src/backend/ai`.
