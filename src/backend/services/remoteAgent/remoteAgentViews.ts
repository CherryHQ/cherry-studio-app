import type {
  AgentMessage,
  AgentMessageListItem,
  AgentPart,
  AgentProjection,
  AgentResult,
  AgentSession,
} from '@cherrystudio/remote-protocol/agent';
import * as z from 'zod';

import {
  wireFollowupSummarySchema,
  type WireAgentDetail,
  type WireAttentionItem,
  type WireFollowupItem,
} from '@/backend/services/desktopConnections/remoteAgentProtocolExtensions';
import {
  REMOTE_AGENT_AVATAR_DIGEST_PATTERN,
  REMOTE_AGENT_AVATAR_MEDIA_TYPES,
  REMOTE_AGENT_PERMISSION_MODES,
  REMOTE_AGENT_TYPES,
  REMOTE_MODEL_CAPABILITIES,
  REMOTE_MODEL_DEFAULT_KINDS,
  REMOTE_MODEL_SOURCES,
  REMOTE_REASONING_EFFORT_OPTIONS,
  REMOTE_SERVICE_TIERS,
  type RemoteAgentDetail,
  type RemoteAttentionItem,
  type RemoteFollowupItem,
  type RemoteModelOption,
  type RemoteModelSummary,
  type RemoteMessagePart,
  type RemoteMessageView,
  type RemoteSessionControls,
  type RemoteSessionSnapshot,
  type RemoteSessionView,
} from '@/shared/contracts/remoteAgent';
import { readInlineCommandPreview } from '@/shared/utils/commandTool';

import { readPresentationPart } from './remotePresentation';

const avatarDigest = z.string().regex(REMOTE_AGENT_AVATAR_DIGEST_PATTERN);
const avatarSchema = z
  .looseObject({
    mediaType: z.enum(REMOTE_AGENT_AVATAR_MEDIA_TYPES),
    lightDigest: avatarDigest,
    darkDigest: avatarDigest.optional(),
  })
  .transform(({ mediaType, lightDigest, darkDigest }) => ({
    mediaType,
    lightDigest,
    ...(darkDigest ? { darkDigest } : {}),
  }));

const modelSourceSchema = z.enum(REMOTE_MODEL_SOURCES);
const providerIconHintSchema = z.string().min(1).max(256);

const effortOptionSchema = z
  .looseObject({
    value: z.string().min(1).max(128),
    name: z.string().min(1).max(256).optional(),
    description: z.string().max(1024).optional(),
  })
  .transform(({ value, name, description }) => ({
    value,
    name: name ?? value,
    ...(description ? { description } : {}),
  }));

const effortCatalogSchema = z
  .looseObject({
    controlId: z.string().min(1).max(256).optional(),
    options: z.array(effortOptionSchema).min(1).max(32),
    defaultValue: z.string().min(1).max(128).optional(),
  })
  .transform(({ controlId, options, defaultValue }) => ({
    ...(controlId ? { controlId } : {}),
    options,
    ...(defaultValue ? { defaultValue } : {}),
  }));

const serviceTierSchema = z.enum(REMOTE_SERVICE_TIERS);
const serviceTierCatalogSchema = z
  .looseObject({
    default: serviceTierSchema,
    options: z.array(serviceTierSchema).min(1).max(8),
  })
  .transform(({ default: defaultTier, options }) => ({ default: defaultTier, options }));

const modelCapabilitySchema = z.enum(REMOTE_MODEL_CAPABILITIES);
const agentTypeSchema = z.enum(REMOTE_AGENT_TYPES);
const permissionModeSchema = z.enum(REMOTE_AGENT_PERMISSION_MODES);
const reasoningEffortSchema = z.enum(REMOTE_REASONING_EFFORT_OPTIONS);
const modelDefaultKindSchema = z.enum(REMOTE_MODEL_DEFAULT_KINDS);
const controlApplicationSchema = z.enum(['session', 'next-turn', 'reconnect']);

const modelSummaryExtrasSchema = z.looseObject({
  source: modelSourceSchema.optional(),
  iconModelId: z.string().min(1).max(2048).optional(),
  providerIconHint: providerIconHintSchema.optional(),
});

const modelSummaryWireSchema = z
  .looseObject({
    modelId: z.string().min(1).max(2048),
    providerId: z.string().min(1).max(256),
    name: z.string().min(1).max(2048),
  })
  .transform((value) => projectModelSummary(value));

const sessionConfigChoiceSchema = z
  .looseObject({
    value: z.string().min(1).max(128),
    name: z.string().min(1).max(256),
    description: z.string().max(512).optional(),
    group: z.string().min(1).max(128).optional(),
    groupName: z.string().min(1).max(256).optional(),
    permissionMode: permissionModeSchema.optional(),
    requiresConfirmation: z.boolean().optional(),
  })
  .transform(
    ({ value, name, description, group, groupName, permissionMode, requiresConfirmation }) => ({
      value,
      name,
      ...(description ? { description } : {}),
      ...(group ? { group } : {}),
      ...(groupName ? { groupName } : {}),
      ...(permissionMode ? { permissionMode } : {}),
      ...(requiresConfirmation ? { requiresConfirmation } : {}),
    }),
  );

const sessionConfigOptionSchema = z.discriminatedUnion('type', [
  z
    .looseObject({
      type: z.literal('boolean'),
      configId: z.string().min(1).max(256),
      name: z.string().min(1).max(256),
      description: z.string().max(512).optional(),
      category: z.string().max(128).optional(),
      role: z.enum(['mode', 'reasoning', 'security']).optional(),
      application: controlApplicationSchema.optional(),
      liveOnly: z.boolean().optional(),
      currentValue: z.boolean(),
      confirmationValue: z.boolean().optional(),
    })
    .transform(
      ({
        type,
        configId,
        name,
        description,
        category,
        role,
        application,
        liveOnly,
        currentValue,
        confirmationValue,
      }) => ({
        type,
        configId,
        name,
        currentValue,
        ...(description ? { description } : {}),
        ...(category ? { category } : {}),
        ...(role ? { role } : {}),
        ...(application ? { application } : {}),
        ...(liveOnly ? { liveOnly } : {}),
        ...(confirmationValue !== undefined ? { confirmationValue } : {}),
      }),
    ),
  z
    .looseObject({
      type: z.literal('select'),
      configId: z.string().min(1).max(256),
      name: z.string().min(1).max(256),
      description: z.string().max(512).optional(),
      category: z.string().max(128).optional(),
      role: z.enum(['mode', 'reasoning', 'security']).optional(),
      application: controlApplicationSchema.optional(),
      liveOnly: z.boolean().optional(),
      currentValue: z.string().min(1).max(128),
      options: z.array(sessionConfigChoiceSchema).max(32),
    })
    .transform(
      ({
        type,
        configId,
        name,
        description,
        category,
        role,
        application,
        liveOnly,
        currentValue,
        options,
      }) => ({
        type,
        configId,
        name,
        currentValue,
        options,
        ...(description ? { description } : {}),
        ...(category ? { category } : {}),
        ...(role ? { role } : {}),
        ...(application ? { application } : {}),
        ...(liveOnly ? { liveOnly } : {}),
      }),
    ),
]);

const sessionModelSelectionSchema = z.enum([
  'selectable',
  'current-only',
  'empty',
  'unsupported',
  'sign-in-required',
]);
const sessionLocalStateSchema = z.enum(['connected', 'connecting', 'idle', 'unavailable']);
const sessionEffortSchema = z
  .looseObject({
    controlId: z.string().min(1).max(256),
    currentValue: z.string().min(1).max(128),
    application: z.enum(['session', 'next-turn']),
    modelId: z.string().min(1).max(2048).optional(),
    options: z.array(z.unknown()).max(32),
  })
  .transform(({ controlId, currentValue, application, modelId, options }) => {
    const parsedOptions = options.flatMap((item) => {
      const parsed = effortOptionSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    });
    return {
      controlId,
      currentValue,
      application,
      options: parsedOptions,
      ...(modelId ? { modelId } : {}),
    };
  });

function projectSessionControls(raw: unknown): RemoteSessionControls | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const model =
    record.model === null
      ? null
      : record.model !== undefined
        ? modelSummaryWireSchema.safeParse(record.model).data
        : undefined;
  const modelOverride =
    typeof record.modelOverride === 'boolean' ? record.modelOverride : undefined;
  const modelSelection = sessionModelSelectionSchema.safeParse(record.modelSelection).data;
  const permissionMode = permissionModeSchema.safeParse(record.permissionMode).data;
  const reasoningEffort = reasoningEffortSchema.safeParse(record.reasoningEffort).data;
  const serviceTier = serviceTierSchema.safeParse(record.serviceTier).data;
  const localState = sessionLocalStateSchema.safeParse(record.localState).data;
  const effort = sessionEffortSchema.safeParse(record.effort).data;
  const configOptions = Array.isArray(record.configOptions)
    ? record.configOptions.slice(0, 16).flatMap((item) => {
        const parsed = sessionConfigOptionSchema.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      })
    : undefined;
  const configOptionsTruncated =
    typeof record.configOptionsTruncated === 'boolean' ? record.configOptionsTruncated : undefined;

  return {
    ...(model !== undefined ? { model } : {}),
    ...(modelOverride !== undefined ? { modelOverride } : {}),
    ...(modelSelection ? { modelSelection } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(serviceTier ? { serviceTier } : {}),
    ...(localState ? { localState } : {}),
    ...(effort && effort.options.length > 0 ? { effort } : {}),
    ...(configOptions?.length ? { configOptions } : {}),
    ...(configOptionsTruncated ? { configOptionsTruncated } : {}),
  };
}

export function projectModelSummary(raw: {
  modelId: string;
  providerId: string;
  name: string;
}): RemoteModelSummary {
  const extras = modelSummaryExtrasSchema.safeParse(raw);
  return {
    modelId: raw.modelId,
    providerId: raw.providerId,
    name: raw.name,
    ...(extras.success && extras.data.source ? { source: extras.data.source } : {}),
    ...(extras.success && extras.data.iconModelId ? { iconModelId: extras.data.iconModelId } : {}),
    ...(extras.success && extras.data.providerIconHint
      ? { providerIconHint: extras.data.providerIconHint }
      : {}),
  };
}

export function projectAgentDetail(raw: WireAgentDetail, includeAvatars = true): RemoteAgentDetail {
  const avatar = includeAvatars ? avatarSchema.safeParse(raw.avatar) : undefined;
  return {
    id: raw.agentId,
    agentType: raw.agentType,
    name: raw.name,
    ...(raw.description ? { description: raw.description } : {}),
    ...(raw.emoji ? { emoji: raw.emoji } : {}),
    ...(avatar?.success ? { avatar: avatar.data } : {}),
    ...(raw.localRuntime?.presetId ? { presetId: raw.localRuntime.presetId } : {}),
    ...(raw.instructions !== undefined ? { instructions: raw.instructions } : {}),
    ...(raw.instructionsTruncated ? { instructionsTruncated: true } : {}),
    model: raw.model ? projectModelSummary(raw.model) : null,
    modelDefaultKind: raw.modelDefaultKind,
    permission: {
      status: raw.permission.status,
      ...(raw.permission.currentMode ? { currentMode: raw.permission.currentMode } : {}),
      ...(raw.permission.currentValue ? { currentValue: raw.permission.currentValue } : {}),
      ...(raw.permission.application ? { application: raw.permission.application } : {}),
      options: raw.permission.options.map((option) => ({
        value: option.value,
        name: option.name,
        ...(option.mode ? { mode: option.mode } : {}),
        ...(option.description ? { description: option.description } : {}),
        ...(option.requiresConfirmation ? { requiresConfirmation: true } : {}),
        ...(option.requiresReconnect ? { requiresReconnect: true } : {}),
      })),
    },
    ...(raw.reasoningEffort ? { reasoningEffort: raw.reasoningEffort } : {}),
    ...(raw.serviceTier ? { serviceTier: raw.serviceTier } : {}),
    ...(raw.mcps ? { mcps: raw.mcps.map(({ id, name, enabled }) => ({ id, name, enabled })) } : {}),
    ...(raw.skills
      ? { skills: raw.skills.map(({ id, name, enabled }) => ({ id, name, enabled })) }
      : {}),
    ...(raw.knowledgeBases
      ? {
          knowledgeBases: raw.knowledgeBases.map(({ id, name, enabled }) => ({
            id,
            name,
            enabled,
          })),
        }
      : {}),
    ...(raw.localRuntime
      ? {
          localRuntime: {
            enabled: raw.localRuntime.enabled,
            protocol: raw.localRuntime.protocol,
            supportsGatewayModels: raw.localRuntime.supportsGatewayModels,
            ...(raw.localRuntime.presetId ? { presetId: raw.localRuntime.presetId } : {}),
            ...(raw.localRuntime.presetName ? { presetName: raw.localRuntime.presetName } : {}),
            ...(raw.localRuntime.supportsSessionRestoreCheck !== undefined
              ? { supportsSessionRestoreCheck: raw.localRuntime.supportsSessionRestoreCheck }
              : {}),
          },
        }
      : {}),
    updatedAt: raw.updatedAt,
  };
}

export function projectModelOption(
  raw: AgentResult<'agent.models.list'>['items'][number],
): RemoteModelOption {
  const record = raw as Record<string, unknown>;
  const effort = effortCatalogSchema.safeParse(record.effort);
  const serviceTier = serviceTierCatalogSchema.safeParse(record.serviceTier);
  const capabilities = Array.isArray(record.capabilities)
    ? record.capabilities.flatMap((entry) => {
        const parsed = modelCapabilitySchema.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      })
    : [];

  return {
    ...projectModelSummary(raw),
    providerName: raw.providerName,
    ...(effort.success ? { effort: effort.data } : {}),
    ...(serviceTier.success ? { serviceTier: serviceTier.data } : {}),
    ...(capabilities.length ? { capabilities } : {}),
  };
}

export function projectAgentPage(page: AgentResult<'agent.agents.list'>, includeAvatars = true) {
  return {
    items: page.items.map((item) => {
      const avatar = includeAvatars ? avatarSchema.safeParse(item.avatar) : undefined;
      const record = item as Record<string, unknown>;
      const agentType = agentTypeSchema.safeParse(record.agentType);
      const presetId =
        typeof record.presetId === 'string' && record.presetId.trim()
          ? record.presetId.trim()
          : undefined;
      const modelDefaultKind = modelDefaultKindSchema.safeParse(record.modelDefaultKind);
      const permissionMode = permissionModeSchema.safeParse(record.permissionMode);
      const model =
        item.model === undefined
          ? undefined
          : item.model === null
            ? null
            : projectModelSummary(item.model);
      return {
        id: item.agentId,
        name: item.name,
        emoji: item.emoji,
        ...(agentType.success ? { agentType: agentType.data } : {}),
        ...(presetId ? { presetId } : {}),
        ...(modelDefaultKind.success ? { modelDefaultKind: modelDefaultKind.data } : {}),
        ...(permissionMode.success ? { permissionMode: permissionMode.data } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(avatar?.success ? { avatar: avatar.data } : {}),
      };
    }),
    next: page.nextCursor ?? undefined,
  };
}

const sessionLinkedSourceSchema = z.enum(['scheduled', 'channel']);
const sessionPendingInteractionCountSchema = z.number().int().nonnegative();

export function projectFollowupItem(raw: WireFollowupItem): RemoteFollowupItem {
  return {
    followupId: raw.followupId,
    revision: raw.revision,
    text: raw.text,
    state: raw.state,
    attachments: raw.attachments.map((attachment) => ({
      attachmentId: attachment.attachmentId,
      filename: attachment.filename,
      mediaType: attachment.mediaType,
      ...(attachment.byteLength ? { byteLength: attachment.byteLength } : {}),
      ...(attachment.sha256 ? { sha256: attachment.sha256 } : {}),
    })),
  };
}

export function projectAttentionItem(raw: WireAttentionItem): RemoteAttentionItem {
  if (raw.kind === 'interaction') {
    return {
      kind: 'interaction',
      sessionId: raw.sessionId,
      agentId: raw.agentId,
      sessionTitle: raw.sessionTitle,
      updatedAt: raw.updatedAt,
      requestedAt: raw.requestedAt,
      interaction: {
        id: raw.interaction.interactionId,
        revision: raw.interaction.revision,
        executionId: raw.interaction.executionId,
        toolCallId: raw.interaction.toolCallId,
        status: raw.interaction.status,
        summary: raw.interaction.summary,
        ...(raw.interaction.kind ? { kind: raw.interaction.kind } : {}),
        ...(raw.interaction.toolName ? { toolName: raw.interaction.toolName } : {}),
        ...(raw.interaction.hasForm !== undefined ? { hasForm: raw.interaction.hasForm } : {}),
        inputDigest: raw.interaction.inputDigest,
        ...(raw.interaction.expiresAt ? { expiresAt: raw.interaction.expiresAt } : {}),
      },
    };
  }
  return {
    kind: 'execution',
    sessionId: raw.sessionId,
    agentId: raw.agentId,
    sessionTitle: raw.sessionTitle,
    updatedAt: raw.updatedAt,
    executionId: raw.executionId,
    status: raw.status,
    ...(raw.pendingInteractionCount !== undefined
      ? { pendingInteractionCount: raw.pendingInteractionCount }
      : {}),
  };
}

export const projectSession = (session: AgentSession): RemoteSessionView => {
  const raw = session as Record<string, unknown>;
  const controls = projectSessionControls(raw.controls);
  const pinned = typeof raw.pinned === 'boolean' ? raw.pinned : undefined;
  const completedAt =
    typeof raw.completedAt === 'string' || raw.completedAt === null ? raw.completedAt : undefined;
  const linkedSource = sessionLinkedSourceSchema.safeParse(raw.linkedSource).data;
  const lastActivityAt =
    typeof raw.lastActivityAt === 'string' && raw.lastActivityAt ? raw.lastActivityAt : undefined;
  const deletedAt = typeof raw.deletedAt === 'string' && raw.deletedAt ? raw.deletedAt : undefined;
  const pendingInteractionCount = sessionPendingInteractionCountSchema.safeParse(
    raw.pendingInteractionCount,
  ).data;
  const followups = wireFollowupSummarySchema.safeParse(raw.followups).data;
  return {
    id: session.sessionId,
    agentId: session.agentId,
    workspaceId: session.workspaceId,
    workspaceKind: session.workspaceKind,
    title: session.title,
    updatedAt: session.updatedAt,
    historyVersion: session.historyRevision,
    ...(pinned !== undefined ? { pinned } : {}),
    ...(completedAt !== undefined ? { completedAt } : {}),
    ...(linkedSource ? { linkedSource } : {}),
    ...(lastActivityAt ? { lastActivityAt } : {}),
    ...(deletedAt ? { deletedAt } : {}),
    ...(pendingInteractionCount !== undefined ? { pendingInteractionCount } : {}),
    ...(followups
      ? {
          followups: {
            revision: followups.revision,
            count: followups.count,
            paused: followups.paused,
            persistence: followups.persistence,
            canPause: followups.canPause,
            canSteer: followups.canSteer,
          },
        }
      : {}),
    ...(controls ? { controls } : {}),
  };
};
export type RemoteResourceDescriptor =
  | { kind: 'part'; part: AgentPart }
  | { kind: 'interaction'; id: string; revision: string; inputDigest: string };
export type ResourceIssuer = (sessionId: string, value: RemoteResourceDescriptor) => string;
export const commandTarget = (scope: string, kind: string, params: Record<string, string>) =>
  JSON.stringify({ scope, kind, params });
type ToolPart = Extract<AgentPart, { kind: 'tool-input' | 'tool-output' }>;
type ToolSources = { first: ToolPart; input?: ToolPart; output?: ToolPart };
/** Part views keyed by their first protocol part; a tool view also depends on its latest input and output. */
export type PartViewCache = WeakMap<
  AgentPart,
  { input?: AgentPart; output?: AgentPart; view: RemoteMessagePart }
>;
function projectPart(
  sessionId: string,
  part: Exclude<AgentPart, ToolPart>,
  issueResource: ResourceIssuer,
): RemoteMessagePart {
  const resource = () => issueResource(sessionId, { kind: 'part', part });
  const presentation = readPresentationPart(part);
  if (presentation) return { id: part.partId, kind: 'presentation', part: presentation };
  if (part.kind === 'text' || part.kind === 'reasoning') {
    const complete = 'text' in part.content;
    return {
      id: part.partId,
      kind: part.kind,
      text: complete ? (part.content as { text: string }).text : '',
      complete,
      state: part.state,
      ...(!complete ? { resource: resource() } : {}),
    };
  }
  if (part.kind === 'data' && part.name === 'file') {
    let metadata: { filename?: string; mediaType?: string } = {};
    if ('text' in part.content) {
      try {
        metadata = JSON.parse(part.content.text);
      } catch {
        /* Unknown metadata stays a named attachment. */
      }
    }
    return {
      id: part.partId,
      kind: 'file',
      name: typeof metadata?.filename === 'string' ? metadata.filename : 'file',
      mediaType: typeof metadata?.mediaType === 'string' ? metadata.mediaType : undefined,
      resource: resource(),
    };
  }
  if (part.kind === 'file')
    return {
      id: part.partId,
      kind: 'file',
      name: part.name,
      mediaType: part.ref.mediaType,
      byteLength: part.ref.byteLength,
      resource: resource(),
    };
  return { id: part.partId, kind: 'data', name: part.name, resource: resource() };
}
function projectTool(
  sessionId: string,
  { first, input, output }: ToolSources,
  issueResource: ResourceIssuer,
): RemoteMessagePart {
  const key = first.toolCallId ?? first.partId;
  const preview =
    input?.state === 'completed' && 'text' in input.content
      ? readInlineCommandPreview(first.toolName, input.content.text)
      : undefined;
  return {
    id: key,
    callId: key,
    kind: 'tool',
    name: first.toolName,
    ...(preview ? { preview } : {}),
    state: output
      ? output.state
      : first.kind === 'tool-input' && first.state === 'completed'
        ? 'input-ready'
        : first.state,
    ...(input ? { input: issueResource(sessionId, { kind: 'part', part: input }) } : {}),
    ...(output ? { output: issueResource(sessionId, { kind: 'part', part: output }) } : {}),
  };
}

export function projectMessage(
  sessionId: string,
  message: AgentMessageListItem,
  parts: readonly AgentPart[],
  issueResource: ResourceIssuer,
  partViews?: PartViewCache,
): RemoteMessageView {
  // A tool's input and output parts merge into one view at the position of the first.
  const entries: (
    | { part: Exclude<AgentPart, ToolPart>; tool?: undefined }
    | { part?: undefined; tool: ToolSources }
  )[] = [];
  const tools = new Map<string, ToolSources>();
  for (const part of parts) {
    if (part.kind === 'tool-input' || part.kind === 'tool-output') {
      const key = part.toolCallId ?? part.partId;
      let tool = tools.get(key);
      if (!tool) {
        tool = { first: part };
        tools.set(key, tool);
        entries.push({ tool });
      }
      if (part.kind === 'tool-input') tool.input = part;
      else tool.output = part;
    } else entries.push({ part });
  }
  // Streaming replaces only the parts it changes; unchanged parts keep their views.
  const result = entries.map(({ part, tool }) => {
    const source = tool ? tool.first : part;
    const cached = partViews?.get(source);
    if (cached && cached.input === tool?.input && cached.output === tool?.output)
      return cached.view;
    const view = tool
      ? projectTool(sessionId, tool, issueResource)
      : projectPart(sessionId, part, issueResource);
    partViews?.set(source, { input: tool?.input, output: tool?.output, view });
    return view;
  });
  return {
    id: message.messageId,
    version: message.revision,
    role: message.role,
    parts: result,
    state:
      message.status === 'pending'
        ? 'streaming'
        : message.status === 'paused'
          ? 'cancelled'
          : message.status,
    ...(message.model ? { model: projectModelSummary(message.model) } : {}),
    ...(message.usage
      ? {
          usage: {
            ...message.usage,
            ...(message.usage.costs
              ? { costs: message.usage.costs.map((cost) => ({ ...cost })) }
              : {}),
          },
        }
      : {}),
    ...(message.failure ? { failure: message.failure } : {}),
  };
}
/** Projected messages and parts keyed by protocol object; valid while their sources keep identity. */
export type MessageViewCache = {
  messages: WeakMap<AgentMessage, { parts: readonly AgentPart[]; view: RemoteMessageView }>;
  parts: PartViewCache;
};
export const createMessageViewCache = (): MessageViewCache => ({
  messages: new WeakMap(),
  parts: new WeakMap(),
});
export function projectSnapshot(
  scope: string,
  value: AgentProjection,
  current: boolean,
  issueResource: ResourceIssuer,
  views?: MessageViewCache,
): RemoteSessionSnapshot {
  const sessionId = value.session.sessionId;
  return {
    historyEpoch: value.cursor.streamEpoch,
    session: projectSession(value.session),
    current,
    ...(current && value.session.idleRevision
      ? {
          sendTarget: commandTarget(scope, 'send', {
            sessionId,
            expectedIdleRevision: value.session.idleRevision,
          }),
        }
      : {}),
    // Events replace only the objects they change, so unchanged messages keep their views.
    messages: Object.values(value.messages).map((message) => {
      const parts = message.partIds.flatMap((id) => value.parts[id] ?? []);
      const cached = views?.messages.get(message);
      if (
        cached?.parts.length === parts.length &&
        cached.parts.every((part, index) => part === parts[index])
      )
        return cached.view;
      const view = projectMessage(sessionId, message, parts, issueResource, views?.parts);
      views?.messages.set(message, { parts, view });
      return view;
    }),
    executions: Object.values(value.executions).map((execution) => ({
      id: execution.executionId,
      state: execution.status,
      messageId: execution.messageId,
      failure: execution.failure,
      persistenceFailure: execution.persistenceFailure,
      durable: execution.durable,
      history: execution.history,
      ...(current && value.session.activeExecutionId === execution.executionId
        ? {
            cancelTarget: commandTarget(scope, 'cancel', {
              sessionId,
              expectedExecutionId: execution.executionId,
            }),
          }
        : {}),
    })),
    interactions: Object.values(value.interactions).map((interaction) => ({
      id: interaction.interactionId,
      executionId: interaction.executionId,
      title: interaction.summary,
      kind: interaction.kind,
      toolName: interaction.toolName,
      hasForm: interaction.hasForm,
      state: interaction.status,
      input: issueResource(sessionId, {
        kind: 'interaction',
        id: interaction.interactionId,
        revision: interaction.revision,
        inputDigest: interaction.inputDigest,
      }),
      ...(current && interaction.status === 'pending'
        ? {
            respondTarget: commandTarget(scope, 'respond', {
              sessionId,
              interactionId: interaction.interactionId,
              expectedRevision: interaction.revision,
              expectedExecutionId: interaction.executionId,
              inputDigest: interaction.inputDigest,
            }),
          }
        : {}),
    })),
  };
}
