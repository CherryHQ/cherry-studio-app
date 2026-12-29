import {
  agentAvatarSchema,
  agentMethods,
  commandReceiptSchema,
  interactionSummarySchema,
  modelSelectionSchema,
  modelSummarySchema,
  sessionSchema,
  taskDetailSchema,
  uploadReferencesSchema,
  workspaceSelectionSchema,
} from '@cherrystudio/remote-protocol/agent';
import * as z from 'zod';

import {
  REMOTE_AGENT_PERMISSION_MODES,
  REMOTE_AGENT_TYPES,
  REMOTE_LOCAL_AGENT_PROTOCOLS,
  REMOTE_MODEL_DEFAULT_KINDS,
  REMOTE_REASONING_EFFORT_OPTIONS,
  REMOTE_SERVICE_TIERS,
} from '@/shared/contracts/remoteAgent';

const opaqueId = z.string().min(1).max(256);
const unicodeText = z.string();
const decimal = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/)
  .max(40);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const timestamp = z.iso.datetime({ offset: false });
const sessionTarget = { sessionId: opaqueId };
const sessionCommand = { commandId: opaqueId, ...sessionTarget };
const pageParams = {
  cursor: opaqueId.optional(),
  limit: z.number().int().min(1).max(100).optional(),
};
const pageOf = <T extends z.ZodType>(item: T) =>
  z.looseObject({
    items: z.array(item).max(100),
    nextCursor: opaqueId.nullable(),
  });

const method = <P extends z.ZodType, R extends z.ZodType>(params: P, result: R) => ({
  params,
  result,
});

const commandMethod = <P extends z.ZodType>(params: P) => method(params, commandReceiptSchema);

const AGENT_INSTRUCTIONS_MAX_BYTES = 16_384;
const utf8Encoder = new TextEncoder();

const boundedInstructionsSchema = unicodeText
  .max(AGENT_INSTRUCTIONS_MAX_BYTES)
  .refine((value) => utf8Encoder.encode(value).length <= AGENT_INSTRUCTIONS_MAX_BYTES, {
    message: 'Instructions exceed 16 KiB UTF-8 limit',
  });

const agentTypeSchema = z.enum(REMOTE_AGENT_TYPES);
const agentPermissionModeSchema = z.enum(REMOTE_AGENT_PERMISSION_MODES);
const reasoningEffortOptionSchema = z.enum(REMOTE_REASONING_EFFORT_OPTIONS);
const serviceTierSelectionSchema = z.enum(REMOTE_SERVICE_TIERS);
const localAgentProtocolSchema = z.enum(REMOTE_LOCAL_AGENT_PROTOCOLS);
const modelDefaultKindSchema = z.enum(REMOTE_MODEL_DEFAULT_KINDS);
const controlApplicationSchema = z.enum(['session', 'next-turn', 'reconnect']);

const agentResourceRefSchema = z.looseObject({
  id: opaqueId,
  name: unicodeText.max(1024),
  enabled: z.boolean(),
});

const agentLocalRuntimeSummarySchema = z.looseObject({
  enabled: z.boolean(),
  protocol: localAgentProtocolSchema,
  presetId: opaqueId.optional(),
  presetName: unicodeText.max(256).optional(),
  supportsGatewayModels: z.boolean(),
  supportsSessionRestoreCheck: z.boolean().optional(),
});

const agentPermissionChoiceSchema = z.looseObject({
  mode: agentPermissionModeSchema.optional(),
  value: unicodeText.min(1).max(128),
  name: unicodeText.min(1).max(256),
  description: unicodeText.max(1024).optional(),
  requiresConfirmation: z.boolean().optional(),
  requiresReconnect: z.boolean().optional(),
});

const agentPermissionControlSchema = z.looseObject({
  status: z.enum(['available', 'connecting', 'unavailable']),
  currentMode: agentPermissionModeSchema.optional(),
  currentValue: unicodeText.min(1).max(128).optional(),
  application: controlApplicationSchema.optional(),
  options: z.array(agentPermissionChoiceSchema).max(32),
});

export const wireAgentDetailSchema = z.looseObject({
  agentId: opaqueId,
  agentType: agentTypeSchema,
  name: unicodeText.max(4096),
  description: unicodeText.max(4096).optional(),
  emoji: unicodeText.trim().min(1).max(64).optional(),
  avatar: agentAvatarSchema.optional(),
  instructions: boundedInstructionsSchema.optional(),
  instructionsTruncated: z.boolean().optional(),
  model: modelSummarySchema.nullable(),
  modelDefaultKind: modelDefaultKindSchema,
  permission: agentPermissionControlSchema,
  reasoningEffort: reasoningEffortOptionSchema.optional(),
  serviceTier: serviceTierSelectionSchema.optional(),
  mcps: z.array(agentResourceRefSchema).max(200).optional(),
  skills: z.array(agentResourceRefSchema).max(200).optional(),
  knowledgeBases: z.array(agentResourceRefSchema).max(200).optional(),
  localRuntime: agentLocalRuntimeSummarySchema.optional(),
  updatedAt: timestamp,
});

export type WireAgentDetail = z.output<typeof wireAgentDetailSchema>;

export const sessionCreateEffortSchema = z.strictObject({
  controlId: opaqueId.optional(),
  value: unicodeText.min(1).max(128),
  modelId: unicodeText.min(1).max(2048).optional(),
});

const attentionKindSchema = z.enum(['interaction', 'execution']);
const catalogDomainSchema = z.enum(['agents', 'sessions', 'attention']);

const attentionSummarySchema = z.looseObject({
  pendingInteractionCount: z.number().int().nonnegative(),
  activeExecutionCount: z.number().int().nonnegative(),
});

const attentionBase = {
  sessionId: opaqueId,
  agentId: opaqueId,
  sessionTitle: unicodeText.max(4096),
  updatedAt: timestamp,
};

export const wireAttentionItemSchema = z.discriminatedUnion('kind', [
  z.looseObject({
    ...attentionBase,
    kind: z.literal('interaction'),
    requestedAt: timestamp,
    interaction: interactionSummarySchema,
  }),
  z.looseObject({
    ...attentionBase,
    kind: z.literal('execution'),
    executionId: opaqueId,
    status: z.enum(['running', 'awaiting-approval', 'finalizing']),
    pendingInteractionCount: z.number().int().nonnegative().optional(),
  }),
]);

export type WireAttentionItem = z.output<typeof wireAttentionItemSchema>;

const followupPersistenceSchema = z.enum(['durable', 'memory']);
const followupStateSchema = z.enum(['queued', 'editing', 'sending']);

export const wireFollowupSummarySchema = z.looseObject({
  revision: decimal,
  count: z.number().int().nonnegative(),
  paused: z.boolean(),
  persistence: followupPersistenceSchema,
  canPause: z.boolean(),
  canSteer: z.boolean(),
});

const wireFollowupAttachmentSchema = z.looseObject({
  attachmentId: opaqueId,
  filename: unicodeText.max(1024),
  mediaType: z.string().min(1).max(128),
  byteLength: decimal.optional(),
  sha256: digest.optional(),
});

export const wireFollowupItemSchema = z.looseObject({
  followupId: opaqueId,
  revision: decimal,
  text: unicodeText.max(32_768),
  attachments: z.array(wireFollowupAttachmentSchema).max(64),
  state: followupStateSchema,
});

export type WireFollowupItem = z.output<typeof wireFollowupItemSchema>;

const followupOrderSchema = z
  .array(opaqueId)
  .min(1)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length);

const taskNameInputSchema = unicodeText
  .min(1)
  .max(200)
  .refine((value) => value === value.trim(), { message: 'Task name must be trimmed' })
  .refine(
    (value) => {
      for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code === 0 || code === 9 || code === 10 || code === 13) return false;
      }
      return true;
    },
    { message: 'Task name cannot contain control characters' },
  )
  .refine((value) => !value.startsWith('__'), {
    message: 'Task name cannot start with "__"',
  });

const taskPromptInputSchema = unicodeText
  .min(1)
  .max(32_768)
  .refine((value) => value.trim().length > 0, { message: 'Task prompt must not be empty' });

const taskTriggerInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('cron'),
    expr: unicodeText
      .min(1)
      .max(4096)
      .refine((value) => value.trim().length > 0, { message: 'Cron expression must not be empty' }),
    timezone: unicodeText.min(1).max(256).optional(),
    limit: z.number().int().positive().optional(),
  }),
  z.strictObject({
    kind: z.literal('interval'),
    ms: z.number().int().min(1).max(2_147_483_647),
    anchor: z.enum(['createdAt', 'lastRun']).optional(),
  }),
  z.strictObject({
    kind: z.literal('once'),
    at: z.number().int().nonnegative(),
  }),
]);

const taskTimeoutMinutesInputSchema = z.union([z.literal(0), z.number().min(1).max(10_080)]);

const taskReuseInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('fresh') }),
  z.strictObject({ kind: z.literal('reuse'), sessionId: opaqueId.nullable().optional() }),
]);

/**
 * Temporary client-side wire schemas mirroring Desktop PRs #30708–#30712 until
 * `@cherrystudio/remote-protocol` >= 0.15.0 is published and upgraded here.
 */
export const remoteAgentExtensionMethods = {
  'agent.sessions.list': method(
    z.strictObject({
      agentId: opaqueId.optional(),
      workspaceId: opaqueId.optional(),
      taskId: opaqueId.optional(),
      search: unicodeText.max(256).optional(),
      inTrash: z.boolean().optional(),
      ...pageParams,
    }),
    pageOf(sessionSchema),
  ),
  'agent.sessions.create': commandMethod(
    z.union([
      z.strictObject({
        commandId: opaqueId,
        agentId: opaqueId,
        workspace: workspaceSelectionSchema,
        model: modelSelectionSchema.optional(),
        title: unicodeText.max(4096).optional(),
        effort: sessionCreateEffortSchema.optional(),
      }),
      z.strictObject({
        commandId: opaqueId,
        agentId: opaqueId,
        workspaceId: opaqueId,
        model: modelSelectionSchema.optional(),
        title: unicodeText.max(4096).optional(),
        effort: sessionCreateEffortSchema.optional(),
      }),
    ]),
  ),
  'agent.agents.get': method(
    z.strictObject({ agentId: opaqueId, sessionId: opaqueId.optional() }),
    z.looseObject({ agent: wireAgentDetailSchema }),
  ),
  'agent.agents.updateControls': method(
    z
      .strictObject({
        agentId: opaqueId,
        sessionId: opaqueId.optional(),
        model: modelSelectionSchema.nullable().optional(),
        permissionMode: agentPermissionModeSchema.optional(),
        confirmedFullAccess: z.boolean().optional(),
        reasoningEffort: reasoningEffortOptionSchema.optional(),
        reasoningValidationModel: modelSelectionSchema.optional(),
        serviceTier: serviceTierSelectionSchema.optional(),
      })
      .refine(
        (input) =>
          input.model !== undefined ||
          input.permissionMode !== undefined ||
          input.reasoningEffort !== undefined ||
          input.serviceTier !== undefined,
        { message: 'At least one control field must be provided' },
      ),
    z.looseObject({ agent: wireAgentDetailSchema }),
  ),
  'agent.sessions.setModel': method(
    z.strictObject({ ...sessionTarget, model: modelSelectionSchema.nullable() }),
    z.looseObject({ session: sessionSchema }),
  ),
  'agent.sessions.setEffort': method(
    z.strictObject({
      ...sessionTarget,
      controlId: opaqueId,
      value: unicodeText.min(1).max(128),
      modelId: unicodeText.min(1).max(2048).optional(),
    }),
    z.looseObject({ session: sessionSchema }),
  ),
  'agent.sessions.setConfigOption': method(
    z.strictObject({
      ...sessionTarget,
      configId: opaqueId,
      value: z.union([unicodeText.min(1).max(256), z.boolean()]),
      confirmedRisk: z.boolean().optional(),
    }),
    z.looseObject({ session: sessionSchema }),
  ),
  'agent.sessions.prepareControls': method(
    z.strictObject(sessionTarget),
    z.looseObject({ session: sessionSchema }),
  ),
  'agent.sessions.update': method(
    z
      .strictObject({
        ...sessionTarget,
        title: unicodeText.max(255).optional(),
        pinned: z.boolean().optional(),
        completed: z.boolean().optional(),
      })
      .refine(
        (input) =>
          input.title !== undefined || input.pinned !== undefined || input.completed !== undefined,
        { message: 'At least one session field must be provided' },
      ),
    z.looseObject({ session: sessionSchema }),
  ),
  'agent.sessions.delete': commandMethod(z.strictObject(sessionCommand)),
  'agent.sessions.restore': commandMethod(z.strictObject(sessionCommand)),
  'agent.sessions.setWorkspace': method(
    z.strictObject({
      ...sessionTarget,
      workspace: workspaceSelectionSchema,
    }),
    z.looseObject({ session: sessionSchema }),
  ),
  'agent.attention.list': method(
    z.strictObject({
      agentId: opaqueId.optional(),
      kinds: z.array(attentionKindSchema).min(1).max(2).optional(),
      ...pageParams,
    }),
    pageOf(wireAttentionItemSchema).extend({
      catalogEpoch: opaqueId,
      catalogRevision: decimal,
      attentionRevision: decimal,
      summary: attentionSummarySchema.optional(),
    }),
  ),
  'agent.catalog.sync': method(
    z.strictObject({
      catalogEpoch: opaqueId.optional(),
      sinceRevision: decimal.optional(),
      agentId: opaqueId.optional(),
    }),
    z.looseObject({
      catalogEpoch: opaqueId,
      catalogRevision: decimal,
      attentionRevision: decimal,
      changed: z.boolean(),
      domains: z.array(catalogDomainSchema).max(16),
      pendingInteractionCount: z.number().int().nonnegative(),
      activeExecutionCount: z.number().int().nonnegative(),
      changedSessionIds: z.array(opaqueId).max(256).optional(),
      truncated: z.boolean().optional(),
    }),
  ),
  'agent.followups.list': method(
    z.strictObject({ ...sessionTarget, ...pageParams }),
    pageOf(wireFollowupItemSchema).extend({
      queueRevision: decimal,
      paused: z.boolean(),
      persistence: followupPersistenceSchema,
      canPause: z.boolean(),
      canSteer: z.boolean(),
    }),
  ),
  'agent.followups.enqueue': commandMethod(
    z
      .strictObject({
        ...sessionCommand,
        text: unicodeText.max(32_768),
        attachments: uploadReferencesSchema.optional(),
        selectionId: opaqueId.optional(),
        mode: z.enum(['queue', 'steer']).optional(),
        expectedExecutionId: opaqueId.optional(),
      })
      .refine((input) => Boolean(input.text.trim()) || Boolean(input.attachments?.length)),
  ),
  'agent.followups.steer': commandMethod(
    z.strictObject({
      ...sessionCommand,
      followupId: opaqueId,
      expectedRevision: decimal,
      expectedExecutionId: opaqueId,
    }),
  ),
  'agent.followups.edit': commandMethod(
    z
      .strictObject({
        ...sessionCommand,
        followupId: opaqueId,
        expectedRevision: decimal,
        text: unicodeText.max(32_768),
        retainAttachmentIds: z
          .array(opaqueId)
          .max(64)
          .refine((ids) => new Set(ids).size === ids.length)
          .optional(),
        addAttachments: uploadReferencesSchema.optional(),
      })
      .refine(
        (input) =>
          Boolean(input.text.trim()) ||
          Boolean(input.retainAttachmentIds?.length) ||
          Boolean(input.addAttachments?.length),
      ),
  ),
  'agent.followups.reorder': commandMethod(
    z
      .strictObject({
        ...sessionCommand,
        expectedOrder: followupOrderSchema,
        order: followupOrderSchema,
      })
      .refine(
        (input) =>
          input.expectedOrder.length === input.order.length &&
          input.order.every((id) => input.expectedOrder.includes(id)),
        { message: 'order must be a permutation of expectedOrder' },
      ),
  ),
  'agent.followups.withdraw': commandMethod(
    z.strictObject({
      ...sessionCommand,
      followupId: opaqueId,
      expectedRevision: decimal.optional(),
    }),
  ),
  'agent.followups.setPaused': commandMethod(
    z.strictObject({
      ...sessionCommand,
      paused: z.boolean(),
      expectedQueueRevision: decimal.optional(),
    }),
  ),
  'agent.tasks.pause': method(
    z.strictObject({ taskId: opaqueId }),
    z.looseObject({ task: taskDetailSchema }),
  ),
  'agent.tasks.resume': method(
    z.strictObject({ taskId: opaqueId }),
    z.looseObject({ task: taskDetailSchema }),
  ),
  'agent.tasks.run': commandMethod(z.strictObject({ commandId: opaqueId, taskId: opaqueId })),
  'agent.tasks.runs.cancel': commandMethod(
    z.strictObject({ commandId: opaqueId, taskId: opaqueId, runId: opaqueId }),
  ),
  'agent.tasks.create': commandMethod(
    z.strictObject({
      commandId: opaqueId,
      agentId: opaqueId,
      name: taskNameInputSchema,
      prompt: taskPromptInputSchema,
      trigger: taskTriggerInputSchema,
      workspace: workspaceSelectionSchema,
      timeoutMinutes: taskTimeoutMinutesInputSchema.optional(),
      reuse: taskReuseInputSchema.optional(),
    }),
  ),
  'agent.tasks.update': method(
    z
      .strictObject({
        taskId: opaqueId,
        expectedUpdatedAt: timestamp.optional(),
        name: taskNameInputSchema.optional(),
        prompt: taskPromptInputSchema.optional(),
        trigger: taskTriggerInputSchema.optional(),
        workspace: workspaceSelectionSchema.optional(),
        timeoutMinutes: taskTimeoutMinutesInputSchema.optional(),
        reuse: taskReuseInputSchema.optional(),
      })
      .refine(
        (input) =>
          input.name !== undefined ||
          input.prompt !== undefined ||
          input.trigger !== undefined ||
          input.workspace !== undefined ||
          input.timeoutMinutes !== undefined ||
          input.reuse !== undefined,
        { message: 'At least one mutable task field must be provided' },
      ),
    z.looseObject({ task: taskDetailSchema }),
  ),
  'agent.tasks.delete': commandMethod(
    z.strictObject({
      commandId: opaqueId,
      taskId: opaqueId,
      deleteConversations: z.boolean().optional(),
    }),
  ),
};

export const extendedAgentMethods = {
  ...agentMethods,
  ...remoteAgentExtensionMethods,
};

const AGENT_CONTROL_EXTENSION_METHODS = new Set<string>([
  'agent.agents.get',
  'agent.agents.updateControls',
  'agent.sessions.setModel',
  'agent.sessions.setEffort',
  'agent.sessions.setConfigOption',
  'agent.sessions.prepareControls',
]);

const SESSION_MANAGEMENT_EXTENSION_METHODS = new Set<string>([
  'agent.sessions.update',
  'agent.sessions.delete',
  'agent.sessions.restore',
  'agent.sessions.setWorkspace',
]);

const ATTENTION_EXTENSION_METHODS = new Set<string>(['agent.attention.list', 'agent.catalog.sync']);

const FOLLOWUP_EXTENSION_METHODS = new Set<string>([
  'agent.followups.list',
  'agent.followups.enqueue',
  'agent.followups.steer',
  'agent.followups.edit',
  'agent.followups.reorder',
  'agent.followups.withdraw',
  'agent.followups.setPaused',
]);

const TASK_MUTATION_EXTENSION_METHODS = new Set<string>([
  'agent.tasks.pause',
  'agent.tasks.resume',
  'agent.tasks.run',
  'agent.tasks.runs.cancel',
  'agent.tasks.create',
  'agent.tasks.update',
  'agent.tasks.delete',
]);

const OPT_IN_AGENT_EXTENSION_METHODS = new Set<string>([
  'agent.tasks.list',
  'agent.tasks.get',
  'agent.tasks.runs.list',
  ...AGENT_CONTROL_EXTENSION_METHODS,
  ...SESSION_MANAGEMENT_EXTENSION_METHODS,
  ...ATTENTION_EXTENSION_METHODS,
  ...FOLLOWUP_EXTENSION_METHODS,
  ...TASK_MUTATION_EXTENSION_METHODS,
]);

export function isAgentControlExtensionMethod(methodName: string): boolean {
  return AGENT_CONTROL_EXTENSION_METHODS.has(methodName);
}

export function isSessionManagementExtensionMethod(methodName: string): boolean {
  return SESSION_MANAGEMENT_EXTENSION_METHODS.has(methodName);
}

export function isAttentionExtensionMethod(methodName: string): boolean {
  return ATTENTION_EXTENSION_METHODS.has(methodName);
}

export function isFollowupExtensionMethod(methodName: string): boolean {
  return FOLLOWUP_EXTENSION_METHODS.has(methodName);
}

export function isTaskMutationExtensionMethod(methodName: string): boolean {
  return TASK_MUTATION_EXTENSION_METHODS.has(methodName);
}

/**
 * Methods that may return JSON-RPC `-32601` (`METHOD_NOT_FOUND`) on older v0.14.1 desktops
 * without requiring a connection-wide upgrade banner (Desktop #30737).
 */
export function isOptInAgentExtensionMethod(methodName: string): boolean {
  return OPT_IN_AGENT_EXTENSION_METHODS.has(methodName);
}
