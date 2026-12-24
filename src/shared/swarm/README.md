# Agent Swarm Core (`src/shared/swarm`)

Pure TypeScript state machine, shared message board protocol, preset templates, and UI projection
selectors for Cherry Studio Mobile's Agent Swarm collaboration system.

## Boundaries

- **Pure TypeScript only**: zero React, React Native, Expo, Drizzle, SQLite, Pi, backend, or
  frontend imports (enforced by `oxlint.config.mts`).
- **Narrowest owner**: Agent Swarm is an app-local multi-agent orchestration module rather than a
  standalone WebView runtime or cross-platform library, so its pure reducer and contracts live in
  `src/shared/swarm/` alongside `src/shared/contracts/swarm.ts` (per `docs/references/code-organization.md`).
- **Adapters live in `src/backend`**: Zero-DB file snapshot storage (`FileSwarmStore`),
  serialized execution, and `SubagentCoordinator` orchestration live in
  `src/backend/services/swarm/` and `src/backend/ai/agent/tools/swarm/`.

## Public Entrypoint

Import only from `@/shared/swarm` (`src/shared/swarm/index.ts`):
- `createSwarmRun`, `spawnSwarmWorkers`, `bindWorkerSession`, `postSwarmMessage`,
  `readSwarmBoard`, `markMemberRead`, `transitionMemberStatus`, `registerSwarmDecision`,
  `resolveSwarmDecision`, `stopSwarmMember`, `completeSwarmRun`, `stopSwarmRun`,
  `reconcileInterruptedSwarm`
- `isValidWorkerName`, `assertValidWorkerName`, `expandSpawnNames`, `parseMentions`,
  `parseBoardMarkers`, `resolveWakeTargets`, `splitMentionSegments`
- `SWARM_TEMPLATES`, `getSwarmTemplate`, `buildSwarmLaunchDraft`, `buildSwarmCoordinatorPrompt`
- `selectSwarmCapsule`, `selectSwarmOverview`, `selectSwarmRoster`, `selectSwarmBoard`,
  `selectPendingDecisionQueue`
- `DEFAULT_REPLAY_BUCKET_COUNT`, `buildSwarmReplayTimeline`, `reconstructSwarmSnapshotAt`,
  `selectSwarmAuditReport`
