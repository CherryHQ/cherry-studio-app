/**
 * Turn preparation for the Mobile Agent Host: everything between admission
 * and the first durable write. `prepareTurn` is a standalone planning stage
 * over explicit ports — it loads the Session, Agent definition, checkpoint,
 * and history, admits attachments, freezes the tool snapshot, preflights the
 * model, and returns one immutable `TurnPlan`. It performs no writes and
 * publishes no events, so every gate can fail here with zero side effects
 * and the stage is testable without a Host instance.
 */

import type { AiUsageAttribution, AiUsageAttributionResolver } from '@/backend/ai/AiService';
import type { PluginGuideSnapshot } from '@/backend/services/builtInMcp';
import {
  buildAutoModelTurnPlan,
  mapReasoningEffortToAutoPreference,
  type AutoModelTurnPlan,
} from '@/backend/services/cloud/autoModelRouter';
import {
  AgentProtocolError,
  type AgentErrorView,
  type AgentInputPart,
  type AgentMessagePart,
  type AgentMessageView,
  type AgentSessionView,
  type AgentStartSessionInput,
  type AgentSubmitMessageInput,
} from '@/shared/contracts/agent';
import { CLOUD_AUTO_MODEL_ID, CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import type { DocumentParserMode } from '@/shared/contracts/fileAttachment';
import type { SkillsModule } from '@/shared/contracts/skills';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { WEB_FETCH_TOOL_NAME, WEB_SEARCH_TOOL_NAME } from '@/shared/data/types/builtInToolNames';
import { createUniqueModelId, parseUniqueModelId } from '@/shared/data/types/model';
import {
  SKILL_ACTIVE_MAX_CHARACTERS,
  SKILL_ACTIVE_MAX_ENTRIES,
  type SkillActivation,
} from '@/shared/data/types/skill';
import { applyToolApprovalMode } from '@/shared/utils/agentToolApproval';
import { isAiSupportedImageMediaType } from '@/shared/utils/imageFileTypes';
import type { AppLanguage } from '@/shared/utils/languages';

import {
  createTurnResourceLedger,
  type ManagedFileResolver,
  type TurnResourceLedger,
} from '../resources/managedFileResolver';
import { raceAbort } from '../runtime';
import type {
  AgentRuntime,
  RuntimeContextCheckpoint,
  RuntimeConversationConfiguration,
  RuntimeMcpNamespace,
  RuntimeModel,
  RuntimeModelPreflight,
  RuntimeTool,
  RuntimeWebTools,
} from '../runtime';
import type {
  AgentSessionStore,
  StoredRuntimeTurnContext,
} from '../sessionStore/AgentSessionStore';
import { ASK_USER_QUESTION_TOOL_NAME, type AskUserQuestion } from '../tools/askUserQuestionTool';
import type { SystemCapabilitySource } from '../tools/builtInToolSource';
import type { AgentRuntimeToolResolver } from '../tools/runtimeTools';
import {
  createSkillTools,
  createSkillManagementTools,
  createSkillCreationTool,
} from '../tools/skill';
import {
  createLoadWorkflowTool,
  getPluginWorkflows,
  requireLoadedWorkflows,
  restoreLoadedWorkflows,
} from '../tools/workflowTool';
import type { AgentDefinition, AgentDefinitionSource } from './agentDefinitions';
import type { CloudAutoPolicyPort } from './agentHostTypes';
import type { AgentImageGenerationPlan, AgentImageGenerationPort } from './agentImageGeneration';
import { validateRuntimeContextCheckpointCandidate } from './contextCheckpoints';
import {
  createAgentInferenceSnapshot,
  type AgentInferenceModelResolver,
} from './inferenceSnapshot';
import { isSkillActivationCurrent, latestSkillActivations } from './skillHistory';
import {
  EMPTY_SKILL_SCOPE,
  createExpandingSkillScope,
  type SkillScopeSource,
  type SkillTurnEntry,
  type SkillTurnScope,
} from './skillScope';
import {
  assertAttachmentRequestSupported,
  resolveManagedInput,
  resolveRuntimeContentAttachments,
} from './turnAttachments';
import type { RuntimeAttachmentContents } from './turnRuntimeInput';

const logger = loggerService.withContext('AgentTurnPreparation');

function fail(code: AgentErrorView['code'], message: string, retryable = false): never {
  throw new AgentProtocolError({ code, message, retryable });
}

export type TurnPreparationDependencies = {
  agents: AgentDefinitionSource;
  /** The Host's `ask_user_question` response channel; calls correlate by turn id. */
  askUser: AskUserQuestion;
  appLanguage?(): AppLanguage;
  cloud?: CloudAutoPolicyPort;
  documentParserMode(): DocumentParserMode;
  files: ManagedFileResolver;
  inferenceModel: AgentInferenceModelResolver;
  imageGeneration?: AgentImageGenerationPort;
  /** The Host keeps the engine binding; preparation consumes that local Runtime. */
  runtime: Pick<AgentRuntime, 'descriptor' | 'preflightModel'>;
  runtimeTools: AgentRuntimeToolResolver;
  /** Optional so tests and hosts without a Skill library prepare turns unchanged. */
  skills?: SkillScopeSource;
  skillWorkflow?: SkillsModule;
  store: Pick<
    AgentSessionStore,
    | 'getLatestContextCheckpoint'
    | 'getSession'
    | 'loadRuntimeTurnContext'
    | 'loadSkillActivations'
    | 'loadWorkflowLoads'
  > &
    Partial<
      Pick<
        AgentSessionStore,
        | 'loadDispatchedDesktopSessions'
        | 'getMessage'
        | 'getSessionAutoModelChoice'
        | 'clearAutoModelChoicesForIdentity'
      >
    >;
  inheritedTask?(id: string): { fork: boolean; parentId: string; originId: string } | undefined;
  systemCapabilities: SystemCapabilitySource;
  webTools?(): Promise<RuntimeWebTools>;
};

/** Everything the Host needs to reserve and execute a turn, frozen before the first write. */
export type TurnPlan = {
  agent: AgentDefinition;
  autoModelPlan?: AutoModelTurnPlan;
  autoModelIdentityKey?: string;
  /** Captured before tools resolve; subsequent Session switches do not alter this turn. */
  workspaceFolderId?: string;
  documentParserMode: DocumentParserMode;
  /** False only for a truly empty Session; drives first-message auto-naming. */
  hasMessages: boolean;
  history: AgentMessageView[];
  /**
   * Present only for an explicit answer retry. `resumeParts` is the recorded
   * assistant prefix the replacement execution keeps; it is empty when the
   * answer restarts from the original question alone.
   */
  retry?: { resumeParts: AgentMessagePart[] };
  inferenceSnapshot: ReturnType<typeof createAgentInferenceSnapshot>;
  /** Canonicalized input parts: file parts rewritten to verified managed facts. */
  inputParts: AgentInputPart[];
  modelPreflight: RuntimeModelPreflight | null;
  subagents?: boolean;
  imageGeneration?: AgentImageGenerationPlan;
  resources: TurnResourceLedger;
  runtimeContextCheckpoint: RuntimeContextCheckpoint | null;
  /** True when rebuilding full history without a usable checkpoint after prior compaction/rejection. */
  contextTokensStale?: boolean;
  runtimeContentAttachments: RuntimeAttachmentContents;
  sessionTitle: string;
  tools: readonly RuntimeTool[];
  mcpNamespaces: readonly RuntimeMcpNamespace[];
  webTools?: RuntimeWebTools;
  pluginGuides: readonly PluginGuideSnapshot[];
  /** Plugin guides loaded earlier in the Session whose connection is still in this turn. */
  workflowInstructions: readonly { key: string; text: string }[];
  /** The Skills usable in this turn, with their pinned revisions. */
  skills: TurnSkillPlan;
  /** Sources whose transient discovery failure removed tools from `tools`. */
  toolDiscoveryFailures?: {
    mcpCapabilitiesAll?: boolean;
    mcpServerIds: ReadonlySet<string>;
    systemCapabilitiesAll: boolean;
  };
  toolDiscoveryWarnings: readonly string[];
  /** The user message parts to reserve, projected from the canonical input. */
  userParts: AgentMessagePart[];
  /** Source captured at admission; the Host binds the reserved message before execution. */
  usageAttribution: TurnUsageAttribution;
};

export type TurnSkillPlan = {
  scope: SkillTurnScope;
  findAndInstall?: boolean;
  create?: boolean;
  /** Explicitly selected Skills with their instructions already loaded. */
  selected: readonly { entry: SkillTurnEntry; instructions: string }[];
  /** Instructions restored from earlier turns' receipts; they ride with the system prompt. */
  active?: ReadonlyMap<string, { entry: SkillTurnEntry; instructions: string }>;
};

export const EMPTY_TURN_SKILL_PLAN: TurnSkillPlan = Object.freeze({
  scope: EMPTY_SKILL_SCOPE,
  selected: Object.freeze([]),
});

/**
 * Attribution for provider calls that turn tools make on the Host's behalf.
 * Tools are created before the assistant message is reserved, so they hold a
 * resolver rather than a snapshot and read the message reference at call time.
 */
type TurnUsageAttribution = {
  /** Binds the reserved assistant message exactly once. */
  bindMessage(ref: NonNullable<AiUsageAttribution['messageRef']>): void;
  /** Reads the attribution as of now; before binding the message reference is null. */
  resolve: AiUsageAttributionResolver;
};

function createTurnUsageAttribution(agent: AgentDefinition): TurnUsageAttribution {
  const capturedSource = Object.freeze({
    type: 'agent' as const,
    id: agent.id,
    name: agent.name,
    icon: null,
  });
  let messageRef: AiUsageAttribution['messageRef'] = null;
  return {
    bindMessage(ref) {
      if (messageRef) {
        throw new Error('The turn usage attribution is already bound to a message.');
      }
      messageRef = Object.freeze({ ...ref });
    },
    resolve: () => ({ source: capturedSource, messageRef }),
  };
}

/**
 * Where a turn sits in the message tree and what it may do. `through` is the
 * message the new question follows (null for a first question); omitted, the
 * Session's selected leaf. A multi-model answer limits its tools to reads.
 */
export type TurnScope = {
  through?: string | null;
  /** A delegated turn inherits the originating workspace, including an explicit unbound workspace. */
  workspaceFolderId?: string | null;
  readOnlyTools?: boolean;
  recovering?: boolean;
};

// A native continuation already contains the prefix. Only import it when rebuilding from Cherry.
async function withInheritedHistory(
  { store, inheritedTask }: TurnPreparationDependencies,
  sessionId: string,
  own: StoredRuntimeTurnContext,
  signal: AbortSignal,
): Promise<StoredRuntimeTurnContext> {
  const task = inheritedTask?.(sessionId);
  if (!task?.fork) return own;
  const origin = await store.getMessage?.(task.parentId, task.originId);
  if (!origin?.parentId) fail('MESSAGE_NOT_FOUND', 'Missing delegation question.');
  const prefix = await store.loadRuntimeTurnContext(task.parentId, null, origin.parentId, {
    signal,
    includeReferencedFiles: true,
  });
  return {
    ...own,
    history: [...prefix.history, ...own.history],
    referencedFileEntryIds: [...prefix.referencedFileEntryIds, ...own.referencedFileEntryIds],
  };
}

export async function prepareTurn(
  dependencies: TurnPreparationDependencies,
  parsed: AgentSubmitMessageInput,
  signal: AbortSignal,
  excludeCheckpointMessageId?: string,
  scope: TurnScope = {},
): Promise<TurnPlan> {
  const documentParserMode = dependencies.documentParserMode();
  const { sessionId } = parsed;
  const { session, configuredAgent } = await loadTurnAgent(
    dependencies,
    parsed,
    signal,
    scope.workspaceFolderId,
  );

  const { storedTurnContext, runtimeContextCheckpoint, contextTokensStale } = await loadTurnContext(
    dependencies,
    sessionId,
    signal,
    excludeCheckpointMessageId,
    scope.through,
  );

  return prepareResolvedTurn(
    dependencies,
    parsed,
    session,
    configuredAgent,
    runtimeContextCheckpoint
      ? storedTurnContext
      : await withInheritedHistory(dependencies, sessionId, storedTurnContext, signal),
    runtimeContextCheckpoint,
    documentParserMode,
    signal,
    scope,
    contextTokensStale,
  );
}

async function loadTurnAgent(
  dependencies: TurnPreparationDependencies,
  parsed: AgentSubmitMessageInput,
  signal: AbortSignal,
  workspaceFolderId?: string | null,
) {
  const session = await raceAbort(dependencies.store.getSession(parsed.sessionId), signal);
  if (!session) fail('SESSION_NOT_FOUND', `Session does not exist: ${parsed.sessionId}`);
  const configuredAgent = await raceAbort(
    dependencies.agents.getAgent(session.agentId, parsed.modelId ?? session.model),
    signal,
  );
  if (!configuredAgent) fail('AGENT_NOT_FOUND', `Agent does not exist: ${session.agentId}`);
  return {
    session: workspaceFolderId === undefined ? session : { ...session, workspaceFolderId },
    configuredAgent,
  };
}

/**
 * Resolve the stored compaction checkpoint and the history it anchors. Every
 * working-copy rebuild — a submission without a current copy, or a retry —
 * reads history through this path, so no caller imports a full transcript the
 * Runtime has already summarized.
 */
export async function loadTurnContext(
  dependencies: Pick<TurnPreparationDependencies, 'store'>,
  sessionId: string,
  signal: AbortSignal,
  /** A retry skips the answer it replaces: that summary describes discarded content. */
  excludeCheckpointMessageId?: string,
  through?: string | null,
  options?: { includeReferencedFiles?: boolean },
): Promise<{
  storedTurnContext: StoredRuntimeTurnContext;
  runtimeContextCheckpoint: RuntimeContextCheckpoint | null;
  contextTokensStale: boolean;
}> {
  const storedContextCandidate = await raceAbort(
    options
      ? dependencies.store.getLatestContextCheckpoint(
          sessionId,
          excludeCheckpointMessageId,
          through,
          signal,
        )
      : dependencies.store.getLatestContextCheckpoint(
          sessionId,
          excludeCheckpointMessageId,
          through,
        ),
    signal,
  );
  const checkpointValidation = storedContextCandidate
    ? validateRuntimeContextCheckpointCandidate(storedContextCandidate.checkpoint)
    : null;
  const requestedCheckpoint = checkpointValidation?.checkpoint ?? null;
  const storedTurnContext = await raceAbort(
    options
      ? dependencies.store.loadRuntimeTurnContext(
          sessionId,
          requestedCheckpoint?.anchorTurnId ?? null,
          through,
          { ...options, signal },
        )
      : dependencies.store.loadRuntimeTurnContext(
          sessionId,
          requestedCheckpoint?.anchorTurnId ?? null,
          through,
        ),
    signal,
  );
  const runtimeContextIssue =
    checkpointValidation?.issue ??
    (requestedCheckpoint && !storedTurnContext.anchorFound
      ? 'CONTEXT_CHECKPOINT_ANCHOR_INVALID'
      : null);
  if (runtimeContextIssue) {
    logger.warn('Agent context checkpoint rejected; replaying full history', {
      code: runtimeContextIssue,
      checkpointMessageId: storedContextCandidate?.assistantMessageId,
      sessionId,
    });
  }
  const resolvedCheckpoint =
    requestedCheckpoint && storedTurnContext.anchorFound ? requestedCheckpoint : null;
  const hasPriorCompaction = storedTurnContext.history.some((message) =>
    message.parts.some(
      (part) => part.type === 'data-compaction-anchor' && part.data.status !== 'skipped',
    ),
  );
  return {
    storedTurnContext,
    runtimeContextCheckpoint: resolvedCheckpoint,
    contextTokensStale:
      resolvedCheckpoint === null &&
      (runtimeContextIssue !== null ||
        excludeCheckpointMessageId !== undefined ||
        hasPriorCompaction),
  };
}

export async function prepareInitialTurn(
  dependencies: TurnPreparationDependencies,
  parsed: AgentStartSessionInput,
  signal: AbortSignal,
  scope: Pick<TurnScope, 'readOnlyTools'> = {},
): Promise<TurnPlan> {
  const documentParserMode = dependencies.documentParserMode();
  const configuredAgent = await raceAbort(
    dependencies.agents.getAgent(parsed.agentId, parsed.modelId ?? parsed.sessionModelId),
    signal,
  );
  if (!configuredAgent) {
    fail('AGENT_NOT_FOUND', `Agent does not exist: ${parsed.agentId}`);
  }
  if (
    parsed.sessionModelId &&
    configuredAgent.allowedModelIds &&
    !configuredAgent.allowedModelIds.includes(parsed.sessionModelId)
  ) {
    fail(
      'CAPABILITY_UNSUPPORTED',
      `Model is not in the Agent's allowed pool: ${parsed.sessionModelId}`,
    );
  }
  const session = {
    agentId: parsed.agentId,
    model: parsed.sessionModelId,
    name: '',
    workspaceFolderId: parsed.workspaceFolderId ?? null,
  };
  const emptyContext: StoredRuntimeTurnContext = {
    anchorFound: true,
    hasMessages: false,
    history: [],
    referencedFileEntryIds: [],
  };

  return prepareResolvedTurn(
    dependencies,
    parsed,
    session,
    configuredAgent,
    await withInheritedHistory(dependencies, parsed.sessionId, emptyContext, signal),
    null,
    documentParserMode,
    signal,
    { ...scope, through: null },
  );
}

/** Native conversations prepare capabilities and new input without reconstructing model history. */
export async function prepareDurableTurn(
  dependencies: TurnPreparationDependencies,
  parsed: AgentSubmitMessageInput,
  referencedFileEntryIds: readonly string[],
  signal: AbortSignal,
  scope: TurnScope = {},
  /** Recovery supplies the admitted identity; null must not inherit the current binding. */
  workspaceFolderId: string | null | undefined = scope.workspaceFolderId,
  options?: {
    hasMessages?: boolean;
    recovering?: boolean;
  },
): Promise<TurnPlan> {
  const { session, configuredAgent } = await loadTurnAgent(
    dependencies,
    parsed,
    signal,
    workspaceFolderId,
  );
  return prepareResolvedTurn(
    dependencies,
    parsed,
    session,
    configuredAgent,
    {
      anchorFound: true,
      hasMessages: options?.hasMessages ?? true,
      history: [],
      referencedFileEntryIds: [...referencedFileEntryIds],
    },
    null,
    dependencies.documentParserMode(),
    signal,
    {
      ...scope,
      ...(options?.recovering ? { recovering: true } : {}),
    },
  );
}

/** Admit input to a busy conversation under the configuration already owned by the runtime. */
export async function prepareQueuedTurn(
  dependencies: TurnPreparationDependencies,
  parsed: AgentSubmitMessageInput,
  referencedFileEntryIds: readonly string[],
  activeConfiguration: RuntimeConversationConfiguration,
  signal: AbortSignal,
  workspaceFolderId?: string | null,
): Promise<TurnPlan> {
  const { session, configuredAgent } = await loadTurnAgent(
    dependencies,
    parsed,
    signal,
    workspaceFolderId,
  );
  const overrides = resolveTurnOverrides(parsed, session, configuredAgent);
  const requestedModel = overrides.modelId
    ? parseUniqueModelId(overrides.modelId)
    : configuredAgent.model;
  assertMinimalModeRequestSupported(configuredAgent, parsed);

  const { model, options } = activeConfiguration;
  const isImage = activeConfiguration.kind === 'image';
  if (
    configuredAgent.mode === 'minimal' &&
    (isImage ||
      activeConfiguration.tools.some((tool) => !isMinimalModeTool(tool)) ||
      activeConfiguration.mcpNamespaces?.length ||
      activeConfiguration.initialInstructions?.length)
  ) {
    fail('SESSION_BUSY', 'Wait for the current turn before switching to minimal mode.', true);
  }
  const modeSwitchMessage =
    'Wait for the current turn before switching between chat and image generation.';
  if (isImage && (parsed.skillIds?.length || parsed.skillAction)) {
    fail('CAPABILITY_UNSUPPORTED', 'Skills cannot be used with image generation.');
  }
  if (!isImage && parsed.imageGeneration) fail('SESSION_BUSY', modeSwitchMessage, true);
  if (model.providerId !== requestedModel.providerId || model.modelId !== requestedModel.modelId) {
    fail('SESSION_BUSY', 'Wait for the current turn before switching models.', true);
  }
  if (
    !isImage &&
    overrides.reasoningEffort !== undefined &&
    normalizeReasoningEffort(overrides.reasoningEffort) !==
      normalizeReasoningEffort(options.reasoningEffort)
  ) {
    fail('SESSION_BUSY', 'Wait for the current turn before changing reasoning effort.', true);
  }

  const history: AgentMessageView[] = [];
  const { availableFiles, inputFiles, parts } = await resolveTurnManagedInput(
    dependencies,
    parsed.parts,
    history,
    signal,
  );
  const resources = createTurnResourceLedger(inputFiles, referencedFileEntryIds, availableFiles);
  const agent = { ...configuredAgent, model, options };
  const documentParserMode = dependencies.documentParserMode();
  const basePlan = {
    agent,
    ...(session.workspaceFolderId ? { workspaceFolderId: session.workspaceFolderId } : {}),
    documentParserMode,
    hasMessages: true,
    history,
    inputParts: parts,
    resources,
    sessionTitle: session.name,
    usageAttribution: createTurnUsageAttribution(agent),
  };

  if (isImage) {
    const imageGeneration = await dependencies.imageGeneration?.prepare({
      workspaceFolderId: session.workspaceFolderId ?? null,
      instructions: configuredAgent.instructions,
      model,
      parts,
      resources,
      settings: parsed.imageGeneration,
      signal,
    });
    if (!imageGeneration) fail('SESSION_BUSY', modeSwitchMessage, true);
    return createImageTurnPlan(
      basePlan,
      imageGeneration,
      await resolveTurnInferenceModel(dependencies, model, signal),
    );
  }

  const runtime = dependencies.runtime;
  const modelPreflight = await preflightTurnModel(runtime, model, signal);
  const canUseTools =
    agent.mode === 'standard' &&
    runtime.descriptor.capabilities.tools &&
    modelPreflight.supportsTools;
  assertSkillRequestSupported(dependencies, parsed, canUseTools);
  if (parsed.skillAction) {
    fail('SESSION_BUSY', 'Wait for the current turn before starting a Skill action.', true);
  }

  let skills = EMPTY_TURN_SKILL_PLAN;
  if (parsed.skillIds?.length) {
    const loadedKeys = new Set(
      (activeConfiguration.initialInstructions ?? []).map(({ key }) => key),
    );
    if (parsed.skillIds.some((skillId) => !loadedKeys.has(`skill:${skillId}`))) {
      fail('SESSION_BUSY', 'Wait for the current turn before loading a new Skill.', true);
    }
    skills = await resolveTurnSkills(dependencies, agent, parsed.skillIds, [], signal);
  }

  assertAttachmentRequestSupported(runtime, parts, history, resources, modelPreflight, agent.mode);
  const runtimeContentAttachments = await resolveRuntimeContentAttachments(
    dependencies.files,
    parts,
    history,
    resources,
    signal,
    modelPreflight,
    documentParserMode,
    model,
    agent.mode,
  );
  const { tools, webTools } = activeConfiguration;
  const resolvedInference = await resolveTurnInferenceAndAutoPlan({
    dependencies,
    sessionId: parsed.sessionId,
    agent,
    history,
    inputParts: parts,
    runtimeContentAttachments,
    tools,
    signal,
  });
  const inferenceSnapshot = createAgentInferenceSnapshot({
    model: resolvedInference.model,
    options,
    tools,
  });
  return {
    ...basePlan,
    ...(resolvedInference.autoModelPlan ? { autoModelPlan: resolvedInference.autoModelPlan } : {}),
    ...(resolvedInference.autoModelIdentityKey
      ? { autoModelIdentityKey: resolvedInference.autoModelIdentityKey }
      : {}),
    inferenceSnapshot,
    modelPreflight,
    runtimeContextCheckpoint: null,
    runtimeContentAttachments,
    tools,
    mcpNamespaces: activeConfiguration.mcpNamespaces ?? [],
    webTools,
    pluginGuides: [],
    workflowInstructions: [],
    skills,
    toolDiscoveryWarnings: [],
    userParts: buildTurnUserParts(parts, runtimeContentAttachments, skills),
  };
}

function normalizeReasoningEffort(value: string | undefined) {
  if (value === 'default') return undefined;
  return value === 'off' ? 'none' : value;
}

const MINIMAL_MODE_TOOL_NAMES = new Set([WEB_SEARCH_TOOL_NAME, WEB_FETCH_TOOL_NAME]);

function isMinimalModeTool(tool: RuntimeTool): boolean {
  return tool.ref.source === 'builtin' && MINIMAL_MODE_TOOL_NAMES.has(tool.ref.capabilityId);
}

export async function prepareResolvedTurn(
  dependencies: TurnPreparationDependencies,
  parsed: AgentSubmitMessageInput | AgentStartSessionInput,
  session: Pick<AgentSessionView, 'agentId' | 'model' | 'name' | 'workspaceFolderId'>,
  configuredAgent: AgentDefinition,
  storedTurnContext: StoredRuntimeTurnContext,
  runtimeContextCheckpoint: RuntimeContextCheckpoint | null,
  documentParserMode: DocumentParserMode,
  signal: AbortSignal,
  scope: TurnScope = {},
  contextTokensStale = false,
): Promise<TurnPlan> {
  const agent = applyTurnOverrides(
    configuredAgent,
    resolveTurnOverrides(parsed, session, configuredAgent),
  );
  if (
    scope.readOnlyTools &&
    (parsed.imageGeneration || parsed.skillIds?.length || parsed.skillAction)
  )
    fail(
      'CAPABILITY_UNSUPPORTED',
      'Multi-model replies support chat models without Skills or image generation.',
    );
  assertMinimalModeRequestSupported(agent, parsed);
  const usageAttribution = createTurnUsageAttribution(agent);
  const runtime = dependencies.runtime;
  const { availableFiles, inputFiles, parts } = await resolveTurnManagedInput(
    dependencies,
    parsed.parts,
    storedTurnContext.history,
    signal,
  );
  const resources = createTurnResourceLedger(
    inputFiles,
    storedTurnContext.referencedFileEntryIds,
    availableFiles,
  );

  const imageGeneration = await dependencies.imageGeneration?.prepare({
    workspaceFolderId: session.workspaceFolderId ?? null,
    instructions: agent.instructions,
    model: agent.model,
    parts,
    resources,
    settings: parsed.imageGeneration,
    signal,
  });
  if (imageGeneration) {
    if (scope.readOnlyTools)
      fail('CAPABILITY_UNSUPPORTED', 'Multi-model replies do not support image generation.');
    if (agent.mode === 'minimal') {
      fail('CAPABILITY_UNSUPPORTED', 'Minimal mode requires a chat model.');
    }
    if (parsed.skillIds?.length || parsed.skillAction)
      fail('CAPABILITY_UNSUPPORTED', 'Skills cannot be used with image generation.');
    return createImageTurnPlan(
      {
        agent,
        ...(session.workspaceFolderId ? { workspaceFolderId: session.workspaceFolderId } : {}),
        documentParserMode,
        hasMessages: storedTurnContext.hasMessages,
        history: storedTurnContext.history,
        inputParts: parts,
        resources,
        sessionTitle: session.name,
        usageAttribution,
      },
      imageGeneration,
      await resolveTurnInferenceModel(dependencies, agent.model, signal),
    );
  }
  if (parsed.imageGeneration) {
    fail('CAPABILITY_UNSUPPORTED', 'Image generation is unavailable for this Agent.');
  }
  const modelPreflight = await preflightTurnModel(runtime, agent.model, signal);
  // Desktop skips the whole function-tool catalog when the model cannot consume it.
  const canUseTools =
    agent.mode === 'standard' &&
    runtime.descriptor.capabilities.tools &&
    modelPreflight.supportsTools;
  assertSkillRequestSupported(dependencies, parsed, canUseTools);

  // Freeze system capabilities, configured MCP tools, and connected plugins so
  // mid-turn changes cannot alter the active catalog. The catalog closes over
  // this turn's resource ledger, never a global file surface. System capability
  // resolution remains optional; configured MCP binding resolution fails closed.
  let systemTools: readonly RuntimeTool[] = [];
  let configuredTools: readonly RuntimeTool[] = [];
  let mcpNamespaces: readonly RuntimeMcpNamespace[] = [];
  let skillTools: readonly RuntimeTool[] = [];
  let pluginGuides: TurnPlan['pluginGuides'] = [];
  let skills: TurnSkillPlan = EMPTY_TURN_SKILL_PLAN;
  let systemCapabilitiesAll = false;
  let mcpCapabilitiesAll = false;
  const failedMcpServerIds = new Set<string>();
  const toolDiscoveryWarnings: string[] = [];
  // A multi-model answer runs beside others, so it never loads Skills or plugin workflows.
  const canUseSkills = canUseTools && !scope.readOnlyTools;
  let receipts: ReturnType<typeof latestSkillActivations> = [];
  if (canUseTools) {
    // Read prior Skill receipts only when this turn can use tools and Skills.
    if (dependencies.skills && canUseSkills)
      receipts = latestSkillActivations(
        await raceAbort(
          dependencies.store.loadSkillActivations(parsed.sessionId, scope.through),
          signal,
        ),
      );
    const resolveSystemTools = async () => {
      try {
        const dispatchedDesktopSessions = await raceAbort(
          dependencies.store.loadDispatchedDesktopSessions?.(parsed.sessionId, scope.through) ?? [],
          signal,
        ).catch((error: unknown) => {
          signal.throwIfAborted();
          logger.warn('Failed to restore dispatched desktop sessions', error as Error);
          return [];
        });
        systemTools = await raceAbort(
          dependencies.systemCapabilities.getTools({
            sessionId: parsed.sessionId,
            workspaceFolderId: session.workspaceFolderId ?? null,
            agentId: agent.id,
            askUser: dependencies.askUser,
            model: agent.model,
            acceptsImages: modelPreflight.inputModalities.includes('image'),
            resources,
            dispatchedDesktopSessions,
            documentParserMode,
            resolveUsageAttribution: usageAttribution.resolve,
          }),
          signal,
        );
      } catch (error) {
        signal.throwIfAborted();
        systemCapabilitiesAll = true;
        logger.warn(
          'Failed to resolve system capabilities; continuing without them',
          error as Error,
        );
      }
    };
    const resolveConfiguredTools = async () => {
      try {
        // The turn signal reaches live MCP discovery so cancelling the send
        // stops the network request rather than only abandoning its result.
        const configured = await raceAbort(
          dependencies.runtimeTools.resolve(
            agent.id,
            (warning) => {
              if (!signal.aborted) toolDiscoveryWarnings.push(warning);
            },
            signal,
            session.workspaceFolderId ?? null,
          ),
          signal,
        );
        configuredTools = configured.tools;
        mcpNamespaces = configured.mcpNamespaces ?? [];
        for (const serverId of configured.unavailableServerIds ?? []) {
          failedMcpServerIds.add(serverId);
        }
        if (canUseSkills) pluginGuides = configured.pluginGuides;
      } catch (error) {
        signal.throwIfAborted();
        if (!scope.recovering) {
          fail('EXECUTION_UNAVAILABLE', 'The configured Agent tools are unavailable.');
        }
        mcpCapabilitiesAll = true;
        logger.warn(
          'Failed to resolve configured Agent tools during recovery; continuing without them',
          error as Error,
        );
      }
    };
    await Promise.all([resolveSystemTools(), resolveConfiguredTools()]);
  }
  if (canUseSkills) {
    skills = await resolveTurnSkills(dependencies, agent, parsed.skillIds ?? [], receipts, signal);
    const expanding = createExpandingSkillScope(skills.scope);
    skills = {
      ...skills,
      scope: expanding.scope,
      findAndInstall: parsed.skillAction === 'find-and-install',
      create: parsed.skillAction === 'create',
    };
    if (skills.scope.entries.length > 0 || dependencies.skillWorkflow) {
      const loaded = [...skills.selected, ...(skills.active?.values() ?? [])];
      skillTools = createSkillTools(skills.scope, {
        loadedSkillIds: loaded.map(({ entry }) => entry.id),
        explicitSkillIds: [
          ...skills.selected.map(({ entry }) => entry.id),
          ...receipts
            .filter(
              (receipt) =>
                receipt.origin === 'explicit' && isSkillActivationCurrent(receipt, skills.scope),
            )
            .map((receipt) => receipt.skillId),
        ],
        instructionCharacters: loaded.reduce(
          (sum, { instructions }) => sum + [...instructions].length,
          0,
        ),
        instructionLengths: new Map(
          loaded.map(({ entry, instructions }) => [entry.id, [...instructions].length]),
        ),
        ...(dependencies.skillWorkflow && dependencies.skills
          ? {
              adaptation: {
                workflow: dependencies.skillWorkflow,
                source: dependencies.skills,
                context: { agentId: agent.id },
                tools: [...systemTools, ...configuredTools],
                askUser: dependencies.askUser,
                language: dependencies.appLanguage?.() ?? 'en-US',
                replace: expanding.replace,
              },
            }
          : {}),
      });
    }
    if (dependencies.skillWorkflow && dependencies.skills) {
      skillTools = [
        ...skillTools,
        createSkillCreationTool(dependencies.skillWorkflow, { deferred: !skills.create }),
        ...createSkillManagementTools({
          workflow: dependencies.skillWorkflow,
          source: dependencies.skills,
          context: { agentId: agent.id },
          installIntent: skills.findAndInstall === true,
          include: expanding.include,
        }),
      ];
    }
  }
  if (
    agent.mode === 'minimal' &&
    runtime.descriptor.capabilities.tools &&
    modelPreflight.supportsTools
  ) {
    try {
      systemTools = await raceAbort(
        dependencies.systemCapabilities.getWebTools?.({ model: agent.model, resources }) ?? [],
        signal,
      );
    } catch (error) {
      signal.throwIfAborted();
      systemCapabilitiesAll = true;
      logger.warn('Failed to resolve web capabilities; continuing without them', error as Error);
    }
  }
  let tools = applyAgentToolApprovalMode(
    [...systemTools, ...configuredTools, ...skillTools],
    agent.toolApprovalMode,
  );
  // Parallel answers run side by side, so they only use tools declared read-only. Connected
  // reads keep the Agent's approval mode; a built-in read that still asks after it is a consent,
  // such as location or health data, and stays out. SSH is scoped to a single-model chat.
  if (scope.readOnlyTools)
    tools = tools.filter(
      (tool) =>
        tool.effect === 'read' &&
        (tool.ref.source !== 'builtin' ||
          (tool.approval === 'auto' && !tool.ref.capabilityId.startsWith('ssh_'))),
    );
  let workflowInstructions: TurnPlan['workflowInstructions'] = [];
  if (pluginGuides.length > 0) {
    const workflows = getPluginWorkflows(pluginGuides);
    tools = [...requireLoadedWorkflows(tools, workflows), createLoadWorkflowTool(workflows)];
    workflowInstructions = restoreLoadedWorkflows(
      workflows,
      await raceAbort(
        dependencies.store.loadWorkflowLoads(parsed.sessionId, scope.through),
        signal,
      ),
    );
  }
  const webTools = runtime.descriptor.capabilities.tools
    ? await raceAbort(Promise.resolve(dependencies.webTools?.()), signal)
    : undefined;

  assertAttachmentRequestSupported(
    runtime,
    parts,
    storedTurnContext.history,
    resources,
    modelPreflight,
    agent.mode,
  );
  const runtimeContentAttachments = await resolveRuntimeContentAttachments(
    dependencies.files,
    parts,
    storedTurnContext.history,
    resources,
    signal,
    modelPreflight,
    documentParserMode,
    agent.model,
    agent.mode,
  );

  const resolvedInference = await resolveTurnInferenceAndAutoPlan({
    dependencies,
    sessionId: 'sessionId' in parsed ? parsed.sessionId : undefined,
    agent,
    history: storedTurnContext.history,
    inputParts: parts,
    runtimeContentAttachments,
    tools,
    signal,
  });
  const inferenceSnapshot = createAgentInferenceSnapshot({
    model: resolvedInference.model,
    options: agent.options,
    tools,
  });

  const userParts = buildTurnUserParts(
    parts,
    runtimeContentAttachments,
    skills,
    parsed.skillAction,
  );

  return {
    agent,
    ...(resolvedInference.autoModelPlan ? { autoModelPlan: resolvedInference.autoModelPlan } : {}),
    ...(resolvedInference.autoModelIdentityKey
      ? { autoModelIdentityKey: resolvedInference.autoModelIdentityKey }
      : {}),
    ...(session.workspaceFolderId ? { workspaceFolderId: session.workspaceFolderId } : {}),
    documentParserMode,
    hasMessages: storedTurnContext.hasMessages,
    history: storedTurnContext.history,
    inferenceSnapshot,
    inputParts: parts,
    modelPreflight,
    ...(canUseTools && !scope.readOnlyTools ? { subagents: true } : {}),
    resources,
    runtimeContextCheckpoint,
    ...(contextTokensStale ? { contextTokensStale: true } : {}),
    runtimeContentAttachments,
    sessionTitle: session.name,
    tools,
    mcpNamespaces,
    webTools,
    toolDiscoveryWarnings,
    userParts,
    pluginGuides,
    workflowInstructions,
    skills,
    toolDiscoveryFailures: {
      mcpCapabilitiesAll,
      mcpServerIds: failedMcpServerIds,
      systemCapabilitiesAll,
    },
    usageAttribution,
  };
}

function resolveTurnOverrides(
  parsed: AgentSubmitMessageInput | AgentStartSessionInput,
  session: Pick<AgentSessionView, 'model'>,
  configuredAgent: AgentDefinition,
) {
  const { allowedModelIds } = configuredAgent;
  // Sync may have cleared the Session's override between reading it and the Agent row.
  const sessionModel =
    session.model && (allowedModelIds?.includes(session.model) ?? true) ? session.model : undefined;
  const overrideModelId = parsed.modelId ?? sessionModel;
  const resolvedModelId =
    overrideModelId ??
    createUniqueModelId(configuredAgent.model.providerId, configuredAgent.model.modelId);
  if (allowedModelIds && !allowedModelIds.includes(resolvedModelId)) {
    fail('CAPABILITY_UNSUPPORTED', `Model is not in the Agent's allowed pool: ${resolvedModelId}`);
  }
  return {
    modelId: overrideModelId,
    reasoningEffort:
      !parsed.reasoningEffortModelId || parsed.reasoningEffortModelId === resolvedModelId
        ? parsed.reasoningEffort
        : undefined,
  };
}

function assertMinimalModeRequestSupported(
  agent: AgentDefinition,
  parsed: AgentSubmitMessageInput | AgentStartSessionInput,
) {
  if (agent.mode === 'minimal' && (parsed.skillIds?.length || parsed.skillAction)) {
    fail('CAPABILITY_UNSUPPORTED', 'Minimal mode does not support Skills.');
  }
  if (agent.mode === 'minimal' && parsed.imageGeneration) {
    fail('CAPABILITY_UNSUPPORTED', 'Minimal mode does not support image generation.');
  }
}

function resolveTurnManagedInput(
  dependencies: TurnPreparationDependencies,
  parts: AgentInputPart[],
  history: AgentMessageView[],
  signal: AbortSignal,
) {
  if (
    !dependencies.runtime.descriptor.capabilities.attachments &&
    parts.some((part) => part.type === 'file')
  ) {
    throw new AgentProtocolError({
      code: 'CAPABILITY_UNSUPPORTED',
      message: 'File attachments are not supported for this Agent.',
      retryable: false,
      attachmentIssue: { code: 'runtime-unsupported' },
    });
  }
  return resolveManagedInput(dependencies.files, parts, history, signal);
}

async function resolveTurnInferenceAndAutoPlan({
  dependencies,
  sessionId,
  agent,
  history,
  inputParts,
  runtimeContentAttachments,
  tools,
  signal,
}: {
  dependencies: TurnPreparationDependencies;
  sessionId?: string;
  agent: AgentDefinition;
  history: readonly AgentMessageView[];
  inputParts: readonly AgentInputPart[];
  runtimeContentAttachments: RuntimeAttachmentContents;
  tools: readonly RuntimeTool[];
  signal: AbortSignal;
}): Promise<{
  model: Awaited<ReturnType<AgentInferenceModelResolver>>;
  autoModelPlan?: AutoModelTurnPlan;
  autoModelIdentityKey?: string;
}> {
  if (agent.model.providerId !== CLOUD_PROVIDER_ID || agent.model.modelId !== CLOUD_AUTO_MODEL_ID) {
    return { model: await resolveTurnInferenceModel(dependencies, agent.model, signal) };
  }
  const cloud = dependencies.cloud;
  if (!cloud) {
    fail('EXECUTION_UNAVAILABLE', 'Cherry Cloud auto model policy is unavailable.');
  }
  if (cloud.refreshAutoPolicy) {
    await raceAbort(cloud.refreshAutoPolicy('if-stale'), signal);
  }
  const cloudState = cloud.getState();
  const identityKey = cloud.getAutoIdentityKey?.() ?? 'guest';
  if (!cloudState.autoPolicy?.enabled) {
    const existingChoice = sessionId
      ? await raceAbort(
          dependencies.store.getSessionAutoModelChoice?.(sessionId) ?? Promise.resolve(null),
          signal,
        )
      : null;
    if (existingChoice) {
      await raceAbort(
        dependencies.store.clearAutoModelChoicesForIdentity?.(identityKey) ?? Promise.resolve(),
        signal,
      );
    }
    fail('EXECUTION_UNAVAILABLE', 'Cherry Cloud auto model is currently unavailable.');
  }

  const stickyChoice = sessionId
    ? await raceAbort(
        dependencies.store.getSessionAutoModelChoice?.(sessionId) ?? Promise.resolve(null),
        signal,
      )
    : null;
  const sendsImages =
    [...runtimeContentAttachments.values()].some(
      (part) =>
        part.type === 'file' || (part.type === 'document-attachment' && part.images.length > 0),
    ) ||
    history.some((message) =>
      message.parts.some(
        (part) =>
          part.type === 'file' &&
          part.purpose === 'input-attachment' &&
          isAiSupportedImageMediaType(part.mediaType),
      ),
    );
  const sendsFiles = [...runtimeContentAttachments.values()].some(
    (part) => part.type === 'text-attachment' && part.inlinePdf === true,
  );
  const autoModelPlan = buildAutoModelTurnPlan({
    policy: cloudState.autoPolicy,
    cloudState,
    stickyChoice,
    identityKey,
    requirements: {
      actionKind: 'agent',
      estimatedInputTokens: estimateAutoTurnInputTokens(
        agent.instructions,
        history,
        inputParts,
        runtimeContentAttachments,
        tools,
      ),
      maxOutputTokens: agent.options.maxOutputTokens ?? 1,
      sendsImages,
      sendsFiles,
      hasTools: tools.length > 0,
      reasoningPreference: mapReasoningEffortToAutoPreference(agent.options.reasoningEffort),
    },
  });
  const firstAttempt = autoModelPlan.attempts[0];
  if (!firstAttempt) {
    fail(
      'CAPABILITY_UNSUPPORTED',
      'No Cherry Cloud auto model candidate satisfies the requirements of this turn.',
    );
  }
  const targetModel: RuntimeModel = {
    providerId: CLOUD_PROVIDER_ID,
    modelId: firstAttempt.modelId,
  };
  let modelSnapshot: Awaited<ReturnType<AgentInferenceModelResolver>>;
  try {
    modelSnapshot = await raceAbort(dependencies.inferenceModel(targetModel), signal);
  } catch {
    signal.throwIfAborted();
    modelSnapshot = {
      uniqueModelId: createUniqueModelId(CLOUD_PROVIDER_ID, firstAttempt.modelId),
      providerId: CLOUD_PROVIDER_ID,
      modelId: firstAttempt.modelId,
      name: firstAttempt.displayName,
    };
  }
  return {
    model: modelSnapshot,
    autoModelPlan,
    autoModelIdentityKey: identityKey,
  };
}

function estimateTextTokens(text: string): number {
  return text.length === 0 ? 0 : Math.ceil(text.length / 4);
}

function estimateAutoTurnInputTokens(
  instructions: string,
  history: readonly AgentMessageView[],
  inputParts: readonly AgentInputPart[],
  runtimeContentAttachments: RuntimeAttachmentContents,
  tools: readonly RuntimeTool[],
): number {
  let tokens = estimateTextTokens(instructions);
  for (const tool of tools) {
    tokens += estimateTextTokens(`${tool.providerName}:${tool.description}`);
  }
  for (const message of history) {
    for (const part of message.parts) {
      if (part.type === 'text' || part.type === 'reasoning') {
        tokens += estimateTextTokens(part.text);
      } else if (part.type === 'dynamic-tool') {
        tokens += estimateTextTokens(part.toolName) + 64;
      }
    }
  }
  for (const part of inputParts) {
    if (part.type === 'text') {
      tokens += estimateTextTokens(part.text);
    } else {
      const attachment = runtimeContentAttachments.get(part.fileEntryId);
      if (attachment?.type === 'text-attachment') {
        tokens += estimateTextTokens(attachment.text);
      } else if (attachment?.type === 'document-attachment') {
        tokens +=
          estimateTextTokens(JSON.stringify({ ...attachment, images: undefined })) +
          attachment.images.length * 512;
      } else if (attachment?.type === 'file') {
        tokens += 512;
      }
    }
  }
  return tokens;
}

async function resolveTurnInferenceModel(
  dependencies: TurnPreparationDependencies,
  model: RuntimeModel,
  signal: AbortSignal,
) {
  try {
    return await raceAbort(dependencies.inferenceModel(model), signal);
  } catch {
    signal.throwIfAborted();
    fail('EXECUTION_UNAVAILABLE', 'The selected model is unavailable.');
  }
}

async function preflightTurnModel(
  runtime: TurnPreparationDependencies['runtime'],
  model: RuntimeModel,
  signal: AbortSignal,
) {
  try {
    return await raceAbort(runtime.preflightModel(model), signal);
  } catch {
    signal.throwIfAborted();
    fail(
      'CAPABILITY_UNSUPPORTED',
      'The selected model or provider endpoint cannot execute this turn.',
    );
  }
}

function assertSkillRequestSupported(
  dependencies: TurnPreparationDependencies,
  parsed: AgentSubmitMessageInput | AgentStartSessionInput,
  canUseTools: boolean,
) {
  if ((parsed.skillIds?.length || parsed.skillAction) && !canUseTools) {
    fail('CAPABILITY_UNSUPPORTED', 'Skills are not supported for this Agent.');
  }

  if (parsed.skillAction && (!dependencies.skillWorkflow || !dependencies.skills))
    fail('CAPABILITY_UNSUPPORTED', 'Skill management is unavailable in this environment.');
}

function createImageTurnPlan(
  basePlan: Pick<
    TurnPlan,
    | 'agent'
    | 'workspaceFolderId'
    | 'documentParserMode'
    | 'hasMessages'
    | 'history'
    | 'inputParts'
    | 'resources'
    | 'sessionTitle'
    | 'usageAttribution'
  >,
  imageGeneration: AgentImageGenerationPlan,
  inferenceModel: Awaited<ReturnType<AgentInferenceModelResolver>>,
): TurnPlan {
  return {
    ...basePlan,
    imageGeneration,
    inferenceSnapshot: createAgentInferenceSnapshot({
      model: inferenceModel,
      options: {},
      tools: [],
      imageGeneration: imageGeneration.settings,
    }),
    modelPreflight: null,
    runtimeContextCheckpoint: null,
    runtimeContentAttachments: new Map(),
    tools: [],
    mcpNamespaces: [],
    pluginGuides: [],
    workflowInstructions: [],
    skills: EMPTY_TURN_SKILL_PLAN,
    toolDiscoveryWarnings: [],
    userParts: basePlan.inputParts.map(
      (part, index): AgentMessagePart =>
        part.type === 'text'
          ? { ...part, id: `input-${index}`, state: 'done' }
          : {
              ...part,
              id: `input-${index}`,
              purpose: 'input-attachment',
              attachmentReport: {
                mode: 'image',
                sourceTruncated: false,
                requestTruncated: false,
              },
            },
    ),
  };
}

function buildTurnUserParts(
  parts: AgentInputPart[],
  runtimeContentAttachments: RuntimeAttachmentContents,
  skills: TurnSkillPlan,
  skillAction?: AgentSubmitMessageInput['skillAction'],
): AgentMessagePart[] {
  const userParts: AgentMessagePart[] = parts.map((part, index) => {
    if (part.type === 'text') return { ...part, id: `input-${index}`, state: 'done' };
    const content = runtimeContentAttachments.get(part.fileEntryId);
    return {
      id: `input-${index}`,
      type: 'file',
      fileEntryId: part.fileEntryId,
      mediaType: part.mediaType,
      ...(part.filename !== undefined ? { filename: part.filename } : {}),
      purpose: 'input-attachment',
      attachmentReport:
        content?.type === 'text-attachment' || content?.type === 'document-attachment'
          ? content.attachmentReport
          : { mode: 'image', sourceTruncated: false, requestTruncated: false },
    };
  });

  if (skills.selected.length > 0 || skillAction) {
    const skillSelections: SkillActivation[] = skills.selected.map(({ entry }) => ({
      skillId: entry.id,
      name: entry.name,
      contentHash: entry.contentHash,
      origin: 'explicit',
    }));
    const textIndex = userParts.findIndex((part) => part.type === 'text');
    if (textIndex < 0)
      userParts.unshift({
        id: 'skill-selection',
        type: 'text',
        text: '',
        state: 'done',
        skillSelections,
        ...(skillAction ? { skillAction: skillAction } : {}),
      });
    else
      userParts[textIndex] = {
        ...(userParts[textIndex] as Extract<AgentMessagePart, { type: 'text' | 'reasoning' }>),
        skillSelections,
        ...(skillAction ? { skillAction: skillAction } : {}),
      };
  }
  return userParts;
}

/**
 * Resolve the Skill scope and load explicit selections. A missing Skill
 * library is not a failure; an explicit selection outside the scope is, since
 * the user asked for something this Agent cannot use.
 */
async function resolveTurnSkills(
  dependencies: Pick<TurnPreparationDependencies, 'skills'>,
  agent: AgentDefinition,
  skillIds: readonly string[],
  activations: readonly SkillActivation[],
  signal: AbortSignal,
): Promise<TurnSkillPlan> {
  if (!dependencies.skills) {
    if (skillIds.length > 0) {
      fail('CAPABILITY_UNSUPPORTED', 'Skills are not available in this environment.');
    }
    return EMPTY_TURN_SKILL_PLAN;
  }
  let scope: SkillTurnScope;
  try {
    scope = await raceAbort(dependencies.skills.resolve({ agentId: agent.id, signal }), signal);
  } catch (error) {
    signal.throwIfAborted();
    if (skillIds.length > 0) {
      fail('EXECUTION_UNAVAILABLE', 'The selected Skills are unavailable.');
    }
    logger.warn('Failed to resolve Agent Skills; continuing without them', error as Error);
    return EMPTY_TURN_SKILL_PLAN;
  }
  const selected: { entry: SkillTurnEntry; instructions: string }[] = [];
  let instructionCharacters = 0;
  for (const skillId of new Set(skillIds)) {
    const entry = scope.entries.find((candidate) => candidate.id === skillId);
    if (!entry || !entry.invocation.userInvocable) {
      fail('CAPABILITY_UNSUPPORTED', `The selected Skill is not usable by this Agent: ${skillId}`);
    }
    const instructions = await raceAbort(scope.readInstructions(entry.id), signal);
    if (instructions === null) {
      fail('EXECUTION_UNAVAILABLE', `The selected Skill package could not be read: ${skillId}`);
    }
    instructionCharacters += [...instructions].length;
    if (instructionCharacters > SKILL_ACTIVE_MAX_CHARACTERS)
      fail(
        'CAPABILITY_UNSUPPORTED',
        'The selected Skills exceed the instruction budget. Select fewer Skills.',
      );
    selected.push({ entry, instructions });
  }
  // Earlier activations stay active while their Skill remains usable; a
  // removed or disabled Skill simply stops contributing instructions.
  const active = new Map<string, { entry: SkillTurnEntry; instructions: string }>();
  for (const activation of activations.toReversed()) {
    if (selected.length + active.size >= SKILL_ACTIVE_MAX_ENTRIES) break;
    if (
      !isSkillActivationCurrent(activation, scope) ||
      selected.some(({ entry }) => entry.id === activation.skillId)
    )
      continue;
    const entry = scope.entries.find((candidate) => candidate.id === activation.skillId)!;
    const instructions = await raceAbort(scope.readInstructions(entry.id), signal);
    if (instructions === null) continue;
    const length = [...instructions].length;
    if (instructionCharacters + length > SKILL_ACTIVE_MAX_CHARACTERS) continue;
    instructionCharacters += length;
    active.set(entry.id, { entry, instructions });
  }
  return { scope, selected, active };
}

function applyTurnOverrides(
  agent: AgentDefinition,
  input: Pick<AgentSubmitMessageInput, 'modelId' | 'reasoningEffort'>,
): AgentDefinition {
  if (input.modelId === undefined && input.reasoningEffort === undefined) {
    return agent;
  }

  const options = { ...agent.options };
  if (input.reasoningEffort !== undefined) {
    options.reasoningEffort = input.reasoningEffort;
  }

  return {
    ...agent,
    ...(input.modelId ? { model: parseUniqueModelId(input.modelId) } : {}),
    options,
  };
}

/**
 * Applies only the Agent's interactive approval preference; the value-level
 * rule lives in the shared policy module next to the MCP approval floor.
 * Choosing auto means the user does not want the turn to stop for them, so it
 * also withholds the question tool: the model asks in its reply instead.
 */
function applyAgentToolApprovalMode(
  tools: readonly RuntimeTool[],
  mode: AgentDefinition['toolApprovalMode'],
): RuntimeTool[] {
  return tools.flatMap((tool) => {
    if (mode === 'auto' && isAskUserQuestionTool(tool)) return [];
    const approval = applyToolApprovalMode(tool.approval, mode, tool.autoApprovalEligible ?? true);
    return [approval === tool.approval ? tool : { ...tool, approval }];
  });
}

function isAskUserQuestionTool({ ref }: RuntimeTool): boolean {
  return ref.source === 'builtin' && ref.capabilityId === ASK_USER_QUESTION_TOOL_NAME;
}
