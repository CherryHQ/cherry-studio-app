import {
  agentAvatarSchema,
  agentMethods,
  commandReceiptSchema,
  interactionSummarySchema,
  modelSelectionSchema,
  modelSummarySchema,
  sessionSchema,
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
};

export const extendedAgentMethods = {
  ...agentMethods,
  ...remoteAgentExtensionMethods,
};

export const REMOTE_EXTENSION_CAPABILITIES = [
  'agentControls',
  'sessionManagement',
  'attention',
  'followups',
] as const;
export type RemoteExtensionCapability = (typeof REMOTE_EXTENSION_CAPABILITIES)[number];

/**
 * Single authoritative registry mapping opt-in extension RPC methods to their negotiated runtime
 * capability domain. `RemoteAgentScope.request()` / `call()` reads this table to gate, mark
 * supported, and degrade capabilities uniformly without per-method boilerplate.
 */
export const REMOTE_EXTENSION_METHOD_CAPABILITY: Readonly<
  Partial<Record<string, RemoteExtensionCapability>>
> = {
  'agent.agents.get': 'agentControls',
  'agent.agents.updateControls': 'agentControls',
  'agent.sessions.setModel': 'agentControls',
  'agent.sessions.setEffort': 'agentControls',
  'agent.sessions.setConfigOption': 'agentControls',
  'agent.sessions.prepareControls': 'agentControls',
  'agent.sessions.update': 'sessionManagement',
  'agent.sessions.delete': 'sessionManagement',
  'agent.sessions.restore': 'sessionManagement',
  'agent.sessions.setWorkspace': 'sessionManagement',
  'agent.attention.list': 'attention',
  'agent.catalog.sync': 'attention',
  'agent.followups.list': 'followups',
  'agent.followups.enqueue': 'followups',
  'agent.followups.steer': 'followups',
  'agent.followups.edit': 'followups',
  'agent.followups.reorder': 'followups',
  'agent.followups.withdraw': 'followups',
  'agent.followups.setPaused': 'followups',
};

const STANDALONE_OPT_IN_METHODS = new Set<string>(['agent.tasks.list', 'agent.tasks.runs.list']);

export function getExtensionMethodCapability(
  methodName: string,
): RemoteExtensionCapability | undefined {
  return REMOTE_EXTENSION_METHOD_CAPABILITY[methodName];
}

/**
 * Maps additive v0.15.0 parameters on existing v0.14.1 strict-object RPC methods to the
 * capability domain that owns them. Older desktops reject unknown fields with JSON-RPC `-32602`
 * (`Invalid params`) without protocol failure data.
 */
export function getAdditiveExtensionParamCapability(
  methodName: string,
  params: unknown,
): RemoteExtensionCapability | undefined {
  if (!params || typeof params !== 'object') return undefined;
  if (methodName === 'agent.sessions.list' && ('search' in params || 'inTrash' in params)) {
    return 'sessionManagement';
  }
  if (methodName === 'agent.sessions.create' && 'effort' in params) {
    return 'agentControls';
  }
  return undefined;
}

/**
 * Methods that may return JSON-RPC `-32601` (`METHOD_NOT_FOUND`) on older v0.14.1 desktops
 * without requiring a connection-wide upgrade banner (Desktop #30737).
 */
export function isOptInAgentExtensionMethod(methodName: string): boolean {
  return (
    STANDALONE_OPT_IN_METHODS.has(methodName) ||
    getExtensionMethodCapability(methodName) !== undefined
  );
}
