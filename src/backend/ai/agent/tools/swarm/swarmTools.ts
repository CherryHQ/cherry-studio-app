import * as z from 'zod';

import type {
  SwarmService,
  SwarmWorkerArtifactFile,
  SwarmWorkerContextMatch,
} from '@/backend/services/swarm';
import {
  COORDINATOR_MEMBER_NAME,
  SwarmError,
  type SwarmArtifactRef,
  type SwarmTemplateId,
} from '@/shared/swarm';

import type { RuntimeArtifact, RuntimeTool, RuntimeToolResult } from '../../runtime';
import { toRuntimeInputSchema } from '../runtimeToolSchema';

export const SWARM_TOOL_NAMES = [
  'swarm_create',
  'swarm_spawn',
  'swarm_post',
  'swarm_status',
  'swarm_complete',
  'swarm_stop',
] as const;

export type SwarmToolName = (typeof SWARM_TOOL_NAMES)[number];

export type SwarmToolAccess = Pick<
  SwarmService,
  | 'completeSwarm'
  | 'createSwarm'
  | 'getStatus'
  | 'postBoardMessage'
  | 'resolveWorkerContext'
  | 'spawnWorkers'
  | 'stopMember'
  | 'stopSwarm'
>;

export type SwarmToolContext = {
  readonly sessionId: string;
  readonly originMessageId?: string;
  readonly workspaceFolderId?: string | null;
  readonly workerContext?: SwarmWorkerContextMatch | null;
};

const templateIdSchema = z.enum([
  'deep-research-synthesis',
  'red-blue-review',
  'parallel-blind-opinions',
]);

const artifactInputSchema = z.strictObject({
  id: z.string().trim().min(1).max(128).optional(),
  fileEntryId: z.string().trim().min(1).max(128).optional(),
  label: z.string().trim().min(1).max(200),
  mediaType: z.string().trim().min(1).max(128).optional(),
  summary: z.string().trim().min(1).max(500).optional(),
});

const createSwarmSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  goal: z.string().trim().min(1).max(4000),
  templateId: templateIdSchema.optional(),
  maxBoardHistory: z.number().int().min(20).max(1000).optional(),
});

const spawnWorkersSchema = z.strictObject({
  swarmId: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(24),
  brief: z.string().trim().min(1).max(16_000),
  n: z.number().int().min(1).max(12).optional(),
  tasks: z.array(z.string().trim().min(1).max(2000)).min(1).max(12).optional(),
  contextMode: z.enum(['fresh', 'fork']).optional(),
  forkFrom: z.string().trim().min(1).max(24).optional(),
  model: z.string().trim().min(1).max(200).optional(),
});

const postMessageSchema = z.strictObject({
  swarmId: z.string().trim().min(1).max(128),
  text: z.string().trim().min(1).max(16_000),
  artifacts: z.array(artifactInputSchema).max(16).optional(),
  readSince: z.number().int().min(0).optional(),
});

const statusSchema = z.strictObject({
  swarmId: z.string().trim().min(1).max(128),
  since: z.number().int().min(0).optional(),
  seqs: z.array(z.number().int().min(1)).max(50).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const completeSwarmSchema = z.strictObject({
  swarmId: z.string().trim().min(1).max(128),
  summary: z.string().trim().min(1).max(16_000),
  artifacts: z.array(artifactInputSchema).max(16).optional(),
});

const stopSwarmSchema = z.strictObject({
  swarmId: z.string().trim().min(1).max(128),
  memberName: z.string().trim().min(1).max(24).optional(),
  reason: z.string().trim().min(1).max(500).optional(),
});

function errorResult(error: unknown): RuntimeToolResult {
  if (error instanceof SwarmError) {
    return {
      value: {
        status: 'error',
        error: { code: error.code, message: error.message, retryable: false },
      },
      artifacts: [],
    };
  }
  const message = error instanceof Error ? error.message : 'Swarm operation failed.';
  return {
    value: {
      status: 'error',
      error: { code: 'SWARM_ERROR', message, retryable: false },
    },
    artifacts: [],
  };
}

function toRuntimeArtifacts(files: readonly SwarmWorkerArtifactFile[]): RuntimeArtifact[] {
  return files.flatMap((file) =>
    file.filename
      ? [
          {
            ref: { kind: 'managed-file' as const, fileEntryId: file.fileEntryId },
            name: file.filename,
            mediaType: file.mediaType,
            kind: 'created' as const,
          },
        ]
      : [],
  );
}

function normalizeArtifacts(
  author: string,
  items: readonly z.infer<typeof artifactInputSchema>[] | undefined,
): SwarmArtifactRef[] {
  if (!items || items.length === 0) return [];
  const now = Date.now();
  return items.map((item, index) => ({
    id: item.id ?? (item.fileEntryId ? `artifact:${item.fileEntryId}` : `artifact:${now}:${index}`),
    ...(item.fileEntryId ? { fileEntryId: item.fileEntryId } : {}),
    label: item.label,
    ...(item.mediaType ? { mediaType: item.mediaType } : {}),
    ...(item.summary ? { summary: item.summary } : {}),
    producedBy: author,
    createdAt: now,
  }));
}

function buildTool(
  capabilityId: SwarmToolName,
  description: string,
  schema: z.ZodType,
  execute: RuntimeTool['execute'],
  effect: 'read' | 'write' = 'write',
): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId },
    providerName: capabilityId,
    displayName: capabilityId,
    description,
    inputSchema: toRuntimeInputSchema(schema),
    approval: 'auto',
    effect,
    execute,
  };
}

export function createSwarmTools(swarm: SwarmToolAccess, context: SwarmToolContext): RuntimeTool[] {
  const isWorker = Boolean(context.workerContext);
  const actorName = context.workerContext?.memberName ?? COORDINATOR_MEMBER_NAME;

  const assertWorkerSwarmScope = (swarmId: string) => {
    if (context.workerContext && context.workerContext.swarmId !== swarmId) {
      throw new SwarmError(
        'SWARM_NOT_ACTIVE',
        `Worker @${actorName} may only interact with its assigned swarm "${context.workerContext.swarmId}".`,
      );
    }
  };

  const tools: RuntimeTool[] = [];

  if (!isWorker) {
    tools.push(
      buildTool(
        'swarm_create',
        'Create a multi-agent Swarm on this conversation with you as coordinator. Use when a complex goal benefits from parallel specialized workers sharing a public message board.',
        createSwarmSchema,
        async ({ input, signal }) => {
          signal.throwIfAborted();
          try {
            const parsed = createSwarmSchema.parse(input);
            const run = await swarm.createSwarm({
              parentSessionId: context.sessionId,
              originMessageId: context.originMessageId,
              title: parsed.title,
              goal: parsed.goal,
              templateId: parsed.templateId as SwarmTemplateId | undefined,
              maxBoardHistory: parsed.maxBoardHistory,
            });
            return {
              value: {
                status: 'ok',
                swarmId: run.id,
                title: run.title,
                goal: run.goal,
                templateId: run.templateId ?? null,
                roster: run.members.map((member) => ({
                  name: member.name,
                  role: member.role,
                  status: member.status,
                })),
              },
              artifacts: [],
            };
          } catch (error) {
            return errorResult(error);
          }
        },
      ),
    );
  }

  tools.push(
    buildTool(
      'swarm_spawn',
      'Spawn one named worker, n homogeneous workers (<name>-1..<name>-n), or sharded workers from tasks[]. Posts each public brief to the shared board and executes workers in parallel. Set contextMode="fork" to inherit parent history with the parent model; omit or use "fresh" for clean context (optionally pinning an enabled model).',
      spawnWorkersSchema,
      async ({ input, signal }) => {
        signal.throwIfAborted();
        try {
          const parsed = spawnWorkersSchema.parse(input);
          assertWorkerSwarmScope(parsed.swarmId);
          const outcome = await swarm.spawnWorkers({
            swarmId: parsed.swarmId,
            name: parsed.name,
            brief: parsed.brief,
            ownerName: actorName,
            n: parsed.n,
            tasks: parsed.tasks,
            contextMode: parsed.contextMode,
            forkFrom: parsed.forkFrom,
            modelId: parsed.model,
            originMessageId: context.originMessageId,
            workspaceFolderId: context.workspaceFolderId,
            signal,
          });
          return {
            value: {
              status: 'ok',
              swarmId: outcome.run.id,
              latestSeq: Math.max(0, outcome.run.nextSeq - 1),
              workers: outcome.spawned.map((worker) => ({
                name: worker.name,
                status: worker.status,
                ...(worker.report ? { report: worker.report } : {}),
                ...(worker.error ? { error: worker.error } : {}),
                files: worker.files.map((file) => ({
                  fileEntryId: file.fileEntryId,
                  name: file.filename ?? file.fileEntryId,
                })),
              })),
            },
            artifacts: toRuntimeArtifacts(outcome.files),
          };
        } catch (error) {
          return errorResult(error);
        }
      },
    ),
    buildTool(
      'swarm_post',
      'Post a concise message to the Swarm shared message board. Address peers with @name or @all to wake waiting/finished workers. Include [done] when finishing your assigned slice or [blocked] when blocked. Pass readSince to pull newer board posts.',
      postMessageSchema,
      async ({ input, signal }) => {
        signal.throwIfAborted();
        try {
          const parsed = postMessageSchema.parse(input);
          assertWorkerSwarmScope(parsed.swarmId);
          const outcome = await swarm.postBoardMessage({
            swarmId: parsed.swarmId,
            author: actorName,
            text: parsed.text,
            artifacts: normalizeArtifacts(actorName, parsed.artifacts),
            readSince: parsed.readSince,
            originMessageId: context.originMessageId,
            workspaceFolderId: context.workspaceFolderId,
            signal,
          });
          return {
            value: {
              status: 'ok',
              swarmId: outcome.run.id,
              seq: outcome.message.seq,
              mentions: [...outcome.message.mentions],
              isBroadcast: outcome.message.isBroadcast,
              markers: [...outcome.message.markers],
              wakeTargets: [...outcome.wakeTargets],
              wokenWorkers: outcome.wokenReceipts.map((worker) => ({
                name: worker.name,
                status: worker.status,
                ...(worker.report ? { report: worker.report } : {}),
                ...(worker.error ? { error: worker.error } : {}),
              })),
              recentMessages: outcome.recentMessages.map((entry) => ({
                seq: entry.seq,
                author: entry.author,
                text: entry.text,
                markers: [...entry.markers],
              })),
            },
            artifacts: toRuntimeArtifacts(outcome.files),
          };
        } catch (error) {
          return errorResult(error);
        }
      },
    ),
    buildTool(
      'swarm_status',
      'Inspect Swarm overview, roster states, pending user decisions, and ordered board messages (optionally filtered by since cursor or seqs). Never poll in a tight loop.',
      statusSchema,
      async ({ input, signal }) => {
        signal.throwIfAborted();
        try {
          const parsed = statusSchema.parse(input);
          assertWorkerSwarmScope(parsed.swarmId);
          const status = await swarm.getStatus({
            swarmId: parsed.swarmId,
            since: parsed.since,
            seqs: parsed.seqs,
            limit: parsed.limit,
          });
          return {
            value: {
              status: 'ok',
              swarmId: status.run.id,
              title: status.overview.title,
              swarmStatus: status.overview.status,
              progressRatio: status.overview.progressRatio,
              roster: status.roster.map(({ member, unreadCount, pendingDecisionCount }) => ({
                name: member.name,
                role: member.role,
                status: member.status,
                ownerName: member.ownerName,
                contextMode: member.contextMode,
                ...(member.modelId ? { modelId: member.modelId } : {}),
                unreadCount,
                pendingDecisionCount,
              })),
              pendingDecisions: status.overview.pendingDecisions.map((decision) => ({
                id: decision.id,
                memberName: decision.memberName,
                kind: decision.kind,
                title: decision.title,
              })),
              messages: status.messages.map((entry) => ({
                seq: entry.seq,
                author: entry.author,
                text: entry.text,
                mentions: [...entry.mentions],
                markers: [...entry.markers],
              })),
            },
            artifacts: [],
          };
        } catch (error) {
          return errorResult(error);
        }
      },
      'read',
    ),
  );

  if (!isWorker) {
    tools.push(
      buildTool(
        'swarm_complete',
        'Complete the Swarm after synthesizing worker outputs. Posts the final [done] coordinator summary to the board and cleanly retires any remaining waiting workers.',
        completeSwarmSchema,
        async ({ input, signal }) => {
          signal.throwIfAborted();
          try {
            const parsed = completeSwarmSchema.parse(input);
            const run = await swarm.completeSwarm({
              swarmId: parsed.swarmId,
              summary: parsed.summary,
              artifacts: normalizeArtifacts(COORDINATOR_MEMBER_NAME, parsed.artifacts),
            });
            return {
              value: {
                status: 'ok',
                swarmId: run.id,
                swarmStatus: run.status,
                summary: run.summary ?? parsed.summary,
                endedAt: run.endedAt ?? run.updatedAt,
              },
              artifacts: [],
            };
          } catch (error) {
            return errorResult(error);
          }
        },
      ),
    );
  }

  tools.push(
    buildTool(
      'swarm_stop',
      'Permanently stop one named worker (memberName) or stop the entire Swarm (omit memberName; coordinator only). Workers may only stop helpers they own and cannot self-stop or stop ancestors.',
      stopSwarmSchema,
      async ({ input, signal }) => {
        signal.throwIfAborted();
        try {
          const parsed = stopSwarmSchema.parse(input);
          assertWorkerSwarmScope(parsed.swarmId);
          if (parsed.memberName) {
            const run = await swarm.stopMember(
              parsed.swarmId,
              parsed.memberName,
              parsed.reason,
              actorName,
            );
            if (!run) {
              throw new SwarmError('SWARM_NOT_ACTIVE', `Swarm "${parsed.swarmId}" does not exist.`);
            }
            return {
              value: {
                status: 'ok',
                swarmId: run.id,
                stoppedMember: parsed.memberName,
                swarmStatus: run.status,
              },
              artifacts: [],
            };
          }

          if (isWorker) {
            throw new SwarmError(
              'CYCLIC_OR_FORBIDDEN_STOP',
              'Only the coordinator or user may stop the entire swarm.',
            );
          }
          const run = await swarm.stopSwarm(parsed.swarmId, parsed.reason, actorName);
          if (!run) {
            throw new SwarmError('SWARM_NOT_ACTIVE', `Swarm "${parsed.swarmId}" does not exist.`);
          }
          return {
            value: {
              status: 'ok',
              swarmId: run.id,
              swarmStatus: run.status,
            },
            artifacts: [],
          };
        } catch (error) {
          return errorResult(error);
        }
      },
    ),
  );

  return tools;
}
