# Agent Swarm Service

Thin backend persistence and orchestration service over `@/shared/swarm` (`src/shared/swarm`).

## Ownership

- `FileSwarmStore` persists `SwarmRun` snapshots (including ordered `SwarmBoardMessage`
  history) as per-swarm JSON files under `<documents>/swarms/<swarmId>.json` with zero SQLite
  schema or migration changes, atomic `.tmp` + `move` writes, per-swarm write serialization,
  bounded finished-run pruning (default 30), and automatic cleanup on parent session deletion.
- `SwarmService` serializes per-swarm mutations, delegates all state transitions and invariants
  to `@/shared/swarm`, projects live worker approval/question waits into the
  centralized pending-decision queue, and drives worker execution through an injected
  `SwarmWorkerExecutor` port.
- Concrete Pi / `SubagentCoordinator` execution lives in `src/backend/ai/agent/host` and is
  injected at bootstrap composition (`createBackend.ts`) so `src/backend/services` never imports
  `src/backend/ai`.
