# Agent Swarm Service

Thin backend persistence and orchestration service over `@/shared/swarm` (`src/shared/swarm`).

## Ownership

- `SqliteSwarmStore` persists `SwarmRun` and ordered `SwarmBoardMessage` rows in `cherry.db`
  (`agent_swarm` and `agent_swarm_message`), cascading deletion from `agent_session`.
- `SwarmService` serializes per-swarm mutations, delegates all state transitions and invariants
  to `@/shared/swarm`, projects live worker approval/question waits into the
  centralized pending-decision queue, and drives worker execution through an injected
  `SwarmWorkerExecutor` port.
- Concrete Pi / `SubagentCoordinator` execution lives in `src/backend/ai/agent/host` and is
  injected at bootstrap composition (`createBackend.ts`) so `src/backend/services` never imports
  `src/backend/ai`.
