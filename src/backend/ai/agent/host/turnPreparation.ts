/**
 * Turn preparation for the Mobile Agent Host: everything between admission
 * and the first durable write. `prepareTurn` is a standalone planning stage
 * over explicit ports — it loads the Session, Agent definition, checkpoint,
 * and history, admits attachments, freezes the tool snapshot, preflights the
 * model, and returns one immutable `TurnPlan`. It performs no writes and
 * publishes no events, so every gate can fail here with zero side effects
 * and the stage is testable without a Host instance.
 */

import { BUILT_IN_SKILL_NAMES, type BuiltInSkillName } from '@cherrystudio/mobile-skills';

import {
  estimateAutoTextTokens,
  hasEligibleAutoModelCandidate,
  mapReasoningEffortToAutoPreference,
} from '@/backend/ai/agent/autoModel';
import type { AutoModelRoutingInput } from '@/backend/ai/agent/autoModel';
import type { AiUsageAttribution, AiUsageAttributionResolver } from '@/backend/ai/AiService';
import type { PluginGuideSnapshot } from '@/backend/services/builtInMcp';
import type { AgentSkillWorkflow, BuiltInSkillOffer } from '@/backend/services/skills';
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
import { loggerService } from '@/shared/core/logger/LoggerService';
import { WEB_FETCH_TOOL_NAME, WEB_SEARCH_TOOL_NAME } from '@/shared/data/builtInTools/names';
import { FileEntryIdSchema, type FileEntryId } from '@/shared/data/types/file';
import { createUniqueModelId, parseUniqueModelId } from '@/shared/data/types/model';
import {
  SKILL_ACTIVE_MAX_CHARACTERS,
  SKILL_ACTIVE_MAX_ENTRIES,
  type SkillActivation,
} from '@/shared/data/types/skill';
import { isAiSupportedImageMediaType } from '@/shared/utils/imageFileTypes';
import type { AppLanguage } from '@/shared/utils/languages';

import {
  createTurnResourceLedger,
  type ManagedFileFact,
  type ManagedFileResolver,
  type TurnResourceLedger,
} from '../resources/managedFileResolver';
import { raceAbort } from '../runtime';
import type {
  AgentRuntime,
  DurableAgentRuntime,
  RuntimeContextCheckpoint,
  RuntimeConversationConfiguration,
  RuntimeMcpNamespace,
  RuntimeModel,
  RuntimeModelPreflight,
  RuntimePromptSection,
  RuntimeTool,
  RuntimeWebTools,
} from '../runtime';
import type {
  AgentSessionStore,
  StoredRuntimeContextCheckpoint,
  StoredRuntimeTurnContext,
  SubagentStore,
} from '../sessionStore/AgentSessionStore';
import type { AgentRuntimeToolResolver } from '../tools';
import type { AskUserQuestion } from '../tools/askUserQuestion';
import { createReadFileContentReader } from '../tools/file/read';
import {
  createSkillTools,
  createSkillManagementTools,
  createSkillCreationTool,
} from '../tools/skill';
import type { SystemCapabilitySource } from '../tools/source';
import {
  createLoadWorkflowTool,
  LOAD_WORKFLOW_TOOL_NAME,
  getFileWorkflow,
  getOpenUIWorkflow,
  getPluginWorkflows,
  requireLoadedWorkflows,
  restoreLoadedWorkflows,
  type PluginWorkflow,
} from '../tools/workflow';
import { bindWorkspaceTargets } from '../tools/workspace/connections';
import type { ApprovedOperationRead } from '../tools/workspaceFileAccess';
import type { AgentDefinition, AgentDefinitionSource } from './agentDefinitions';
import type { CloudAutoPolicyPort } from './agentHostTypes';
import type { AgentImageGenerationPlan, AgentImageGenerationPort } from './agentImageGeneration';
import { isSkillCatalogTruncated } from './agentSystemPrompt';
import {
  canSuggestBuiltInSkill,
  matchesBuiltInSkillInput,
  withBuiltInSkillOffer,
} from './builtInSkillOffers';
import { validateRuntimeContextCheckpointCandidate } from './contextCheckpoints';
import {
  createAgentInferenceSnapshot,
  type AgentInferenceModelResolver,
} from './inferenceSnapshot';
import { isSkillActivationCurrent, latestSkillActivations } from './skillHistory';
import {
  EMPTY_SKILL_SCOPE,
  createExpandingSkillScope,
  type SkillInstructionBudget,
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
import {
  deferResourceTools,
  resolveTurnToolPolicy,
  resolveTurnWebTools,
  selectTurnTools,
} from './turnToolPolicy';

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
  runtime: Pick<AgentRuntime, 'descriptor' | 'preflightModel'> &
    Pick<
      DurableAgentRuntime,
      'isContextCheckpointCompatible' | 'projectContextSummary' | 'contextCheckpointResumeTurnId'
    >;
  runtimeTools: AgentRuntimeToolResolver;
  /** Optional so tests and hosts without a Skill library prepare turns unchanged. */
  skills?: SkillScopeSource;
  skillWorkflow?: AgentSkillWorkflow;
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
        | 'hasTextOnlyPrefix'
      >
    > & {
      subagents?: Pick<SubagentStore, 'parentId'> & Partial<Pick<SubagentStore, 'list'>>;
    };
  inheritedTask?(id: string):
    | {
        fork: boolean;
        parentId: string;
        originId: string;
        fileEntryIds?: readonly string[];
        inheritedFileEntryIds?: readonly string[];
        inheritedSkillIds?: readonly string[];
        inheritedWorkflowIds?: readonly string[];
      }
    | undefined;
  systemCapabilities: SystemCapabilitySource;
  webTools?(): Promise<RuntimeWebTools>;
};

/** Everything the Host needs to reserve and execute a turn, frozen before the first write. */
export type TurnPlan = {
  modelSource?: 'turn' | 'session' | 'agent';
  agent: AgentDefinition;
  autoRouting?: AutoModelRoutingInput;
  /** Captured before tools resolve; subsequent Session switches do not alter this turn. */
  workspaceFolderId?: string;
  canSelectWorkspace?: boolean;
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
  delegated?: boolean;
  readOnlyTools?: boolean;
  authorizedFileEntryIds?: readonly string[];
  inheritedFileEntryIds?: readonly string[];
  sharedFiles?: readonly ManagedFileFact[];
  subagents?: boolean;
  /** True when the Session already has delegated subagent history. */
  hasSubagentHistory?: boolean;
  imageGeneration?: AgentImageGenerationPlan;
  resources: TurnResourceLedger;
  /** Request-local outside-library file grants preserved across approval refreshes. */
  approvedOperationReads?: Map<FileEntryId, ApprovedOperationRead>;
  /** Request-local `library_read_file` edit grants preserved across approval refreshes. */
  approvedLibraryReads?: Set<string>;
  runtimeContextCheckpoint: RuntimeContextCheckpoint | null;
  /** Replayed usage may have been measured with a different prompt or compacted prefix. */
  contextTokensStale?: boolean;
  runtimeContentAttachments: RuntimeAttachmentContents;
  sessionTitle: string;
  tools: readonly RuntimeTool[];
  mcpNamespaces: readonly RuntimeMcpNamespace[];
  webTools?: RuntimeWebTools;
  pluginGuides: readonly PluginGuideSnapshot[];
  /** Plugin guides loaded earlier in the Session whose connection is still in this turn. */
  workflowInstructions: readonly RuntimePromptSection[];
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

/** Only the original request can resume its offers and instruction charges. Never a grant. */
type LiveTurnSkills = {
  agentId: string;
  budget: SkillInstructionBudget;
  offers: Pick<BuiltInSkillOffer, 'name' | 'id' | 'contentHash' | 'checkLibrary'>[];
};

export type TurnSkillPlan = {
  scope: SkillTurnScope;
  live?: LiveTurnSkills;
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
  modelSource?: TurnPlan['modelSource'];
  through?: string | null;
  /** A delegated turn inherits the originating workspace, including an explicit unbound workspace. */
  workspaceFolderId?: string | null;
  /** True for a delegated subagent session across initial execution, follow-ups, and recovery. */
  delegated?: boolean;
  readOnlyTools?: boolean;
  /** Parent-authorized managed file IDs explicitly granted to a delegated task. */
  authorizedFileEntryIds?: readonly string[];
  /** Parent file grants snapshotted when a forked subagent started. */
  inheritedFileEntryIds?: readonly string[];
  /** Parent active Skill IDs snapshotted when a forked subagent started. */
  inheritedSkillIds?: readonly string[];
  /** Parent loaded plugin workflow IDs snapshotted when a forked subagent started. */
  inheritedWorkflowIds?: readonly string[];
  /** Deferred tool names to expose eagerly in the turn's first round. */
  primedTools?: readonly string[];
  recovering?: boolean;
  liveSkills?: LiveTurnSkills;
  approvedOperationReads?: Map<FileEntryId, ApprovedOperationRead>;
  approvedLibraryReads?: Set<string>;
};

// A native continuation already contains the prefix. Only import it when rebuilding from Cherry.
async function resolveInheritedContext(
  dependencies: TurnPreparationDependencies,
  sessionId: string,
  own: StoredRuntimeTurnContext,
  ownCheckpoint: RuntimeContextCheckpoint | null,
  ownContextTokensStale: boolean,
  promptMode: 'managed' | 'raw',
  signal: AbortSignal,
): Promise<{
  storedTurnContext: StoredRuntimeTurnContext;
  runtimeContextCheckpoint: RuntimeContextCheckpoint | null;
  contextTokensStale: boolean;
}> {
  const task = dependencies.inheritedTask?.(sessionId);
  if (!task) {
    return {
      storedTurnContext: own,
      runtimeContextCheckpoint: ownCheckpoint,
      contextTokensStale: ownContextTokensStale,
    };
  }
  const granted = [
    ...new Set([...(task.fileEntryIds ?? []), ...(task.inheritedFileEntryIds ?? [])]),
  ];
  if (!task.fork) {
    return {
      storedTurnContext: granted.length
        ? {
            ...own,
            referencedFileEntryIds: [...new Set([...granted, ...own.referencedFileEntryIds])],
          }
        : own,
      runtimeContextCheckpoint: ownCheckpoint,
      contextTokensStale: ownContextTokensStale,
    };
  }
  const origin = await dependencies.store.getMessage?.(task.parentId, task.originId);
  if (!origin?.parentId) fail('MESSAGE_NOT_FOUND', 'Missing delegation question.');
  if (ownCheckpoint) {
    // Own compaction checkpoint supersedes parent message replay, never inherited file grants.
    const parentReferenced =
      task.inheritedFileEntryIds !== undefined
        ? []
        : (
            await dependencies.store.loadRuntimeTurnContext(task.parentId, null, origin.parentId, {
              includeReferencedFiles: true,
              signal,
            })
          ).referencedFileEntryIds;
    return {
      storedTurnContext: {
        ...own,
        referencedFileEntryIds: [
          ...new Set([...parentReferenced, ...granted, ...own.referencedFileEntryIds]),
        ],
      },
      runtimeContextCheckpoint: ownCheckpoint,
      contextTokensStale: ownContextTokensStale,
    };
  }
  const prefix = await loadTurnContext(
    dependencies,
    task.parentId,
    signal,
    undefined,
    origin.parentId,
    { includeReferencedFiles: true, promptMode },
  );
  return {
    storedTurnContext: {
      ...own,
      history: [...prefix.storedTurnContext.history, ...own.history],
      referencedFileEntryIds: [
        ...new Set([
          ...prefix.storedTurnContext.referencedFileEntryIds,
          ...granted,
          ...own.referencedFileEntryIds,
        ]),
      ],
    },
    runtimeContextCheckpoint: prefix.runtimeContextCheckpoint,
    contextTokensStale: ownContextTokensStale || prefix.contextTokensStale,
  };
}

export type LoadedTurnAgent = {
  session: Pick<AgentSessionView, 'agentId' | 'model' | 'name' | 'workspaceFolderId'>;
  configuredAgent: AgentDefinition;
};

export async function prepareTurn(
  dependencies: TurnPreparationDependencies,
  parsed: AgentSubmitMessageInput,
  signal: AbortSignal,
  excludeCheckpointMessageId?: string,
  scope: TurnScope = {},
  preloadedAgent?: LoadedTurnAgent,
): Promise<TurnPlan> {
  const documentParserMode = dependencies.documentParserMode();
  const { sessionId } = parsed;
  const { session, configuredAgent } =
    preloadedAgent ?? (await loadTurnAgent(dependencies, parsed, signal, scope.workspaceFolderId));

  const promptMode = configuredAgent.mode === 'pure' ? 'raw' : 'managed';
  const ownContext = await loadTurnContext(
    dependencies,
    sessionId,
    signal,
    excludeCheckpointMessageId,
    scope.through,
    { promptMode },
  );
  const { storedTurnContext, runtimeContextCheckpoint, contextTokensStale } =
    await resolveInheritedContext(
      dependencies,
      sessionId,
      ownContext.storedTurnContext,
      ownContext.runtimeContextCheckpoint,
      ownContext.contextTokensStale,
      promptMode,
      signal,
    );

  return prepareResolvedTurn(
    dependencies,
    parsed,
    session,
    configuredAgent,
    storedTurnContext,
    runtimeContextCheckpoint,
    documentParserMode,
    signal,
    scope,
    contextTokensStale,
  );
}

export async function loadTurnAgent(
  dependencies: TurnPreparationDependencies,
  parsed: AgentSubmitMessageInput,
  signal: AbortSignal,
  workspaceFolderId?: string | null,
): Promise<LoadedTurnAgent> {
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
  dependencies: Pick<TurnPreparationDependencies, 'store'> &
    Partial<Pick<TurnPreparationDependencies, 'runtime'>>,
  sessionId: string,
  signal: AbortSignal,
  /** A retry skips the answer it replaces: that summary describes discarded content. */
  excludeCheckpointMessageId?: string,
  through?: string | null,
  options?: { includeReferencedFiles?: boolean; promptMode?: 'managed' | 'raw' },
): Promise<{
  storedTurnContext: StoredRuntimeTurnContext;
  runtimeContextCheckpoint: RuntimeContextCheckpoint | null;
  contextTokensStale: boolean;
}> {
  const { promptMode = 'managed', ...storeOptions } = options ?? {};
  const hasStoreOptions = storeOptions.includeReferencedFiles !== undefined;
  const { store, runtime } = dependencies;
  let before: string | undefined;
  let rejectedSummaryBoundary: string | undefined;
  let requestedCheckpoint: RuntimeContextCheckpoint | null = null;
  let skippedCandidate = false;
  for (;;) {
    const candidate: StoredRuntimeContextCheckpoint | null = await raceAbort(
      before
        ? store.getLatestContextCheckpoint(sessionId, excludeCheckpointMessageId, through, signal, {
            beforeAssistantMessageId: before,
            promptMode,
            rejectedSummaryBoundary,
            nativeSinceUserMessageId: requestedCheckpoint?.replayFromUserMessageId,
          })
        : hasStoreOptions
          ? store.getLatestContextCheckpoint(sessionId, excludeCheckpointMessageId, through, signal)
          : store.getLatestContextCheckpoint(sessionId, excludeCheckpointMessageId, through),
      signal,
    );
    if (!candidate || candidate.assistantMessageId === before) break;
    before = candidate.assistantMessageId;
    const { checkpoint, issue } = validateRuntimeContextCheckpointCandidate(candidate.checkpoint);
    if (!checkpoint) {
      logger.warn('Agent context checkpoint rejected', {
        code: issue,
        checkpointMessageId: before,
        sessionId,
      });
    } else if (
      runtime?.isContextCheckpointCompatible?.(checkpoint, promptMode) ??
      (checkpoint.promptMode ?? 'managed') === promptMode
    ) {
      requestedCheckpoint = checkpoint;
      break;
    } else if (!requestedCheckpoint) {
      const summary = runtime?.projectContextSummary?.(checkpoint, promptMode);
      if (
        summary?.replayFromUserMessageId &&
        store.hasTextOnlyPrefix &&
        (await raceAbort(
          store.hasTextOnlyPrefix(sessionId, summary.replayFromUserMessageId, signal),
          signal,
        ))
      ) {
        // Prefer a native snapshot if it already includes some of the retained turns.
        // An older one would replay more history than the verified summary.
        requestedCheckpoint = summary;
      } else {
        rejectedSummaryBoundary = summary?.replayFromUserMessageId ?? rejectedSummaryBoundary;
      }
    }
    skippedCandidate = true;
  }

  const anchor = requestedCheckpoint?.anchorTurnId ?? null;
  const replayFromUserMessageId = requestedCheckpoint?.replayFromUserMessageId;
  const resumeTurnId = requestedCheckpoint
    ? runtime?.contextCheckpointResumeTurnId?.(requestedCheckpoint)
    : undefined;
  const storedTurnContext = await raceAbort(
    hasStoreOptions || replayFromUserMessageId || resumeTurnId
      ? store.loadRuntimeTurnContext(sessionId, anchor, through, {
          ...storeOptions,
          signal,
          replayFromUserMessageId,
          resumeTurnId,
        })
      : store.loadRuntimeTurnContext(sessionId, anchor, through),
    signal,
  );
  if (requestedCheckpoint && !storedTurnContext.anchorFound) {
    logger.warn('Agent context checkpoint rejected; replaying full history', {
      code: 'CONTEXT_CHECKPOINT_ANCHOR_INVALID',
      anchorTurnId: requestedCheckpoint.anchorTurnId,
      sessionId,
    });
  }
  const resolvedCheckpoint = storedTurnContext.anchorFound ? requestedCheckpoint : null;
  const hasPriorCompaction = storedTurnContext.history.some((message) =>
    message.parts.some(
      (part) => part.type === 'data-compaction-anchor' && part.data.status !== 'skipped',
    ),
  );
  return {
    storedTurnContext,
    runtimeContextCheckpoint: resolvedCheckpoint,
    // Tail measurements may include another mode's prompt or a different compacted prefix.
    contextTokensStale:
      skippedCandidate ||
      Boolean(replayFromUserMessageId) ||
      (!resolvedCheckpoint &&
        (requestedCheckpoint !== null ||
          excludeCheckpointMessageId !== undefined ||
          hasPriorCompaction)),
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

  const inherited = await resolveInheritedContext(
    dependencies,
    parsed.sessionId,
    emptyContext,
    null,
    false,
    configuredAgent.mode === 'pure' ? 'raw' : 'managed',
    signal,
  );

  return prepareResolvedTurn(
    dependencies,
    parsed,
    session,
    configuredAgent,
    inherited.storedTurnContext,
    inherited.runtimeContextCheckpoint,
    documentParserMode,
    signal,
    { ...scope, through: null },
    inherited.contextTokensStale,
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
    preloadedAgent?: LoadedTurnAgent;
  },
): Promise<TurnPlan> {
  const { session, configuredAgent } =
    options?.preloadedAgent ??
    (await loadTurnAgent(dependencies, parsed, signal, workspaceFolderId));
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
  scope: Pick<
    TurnScope,
    'delegated' | 'readOnlyTools' | 'authorizedFileEntryIds' | 'inheritedFileEntryIds'
  > = {},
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
  assertModeRequestSupported(configuredAgent, parsed);

  const { model, options } = activeConfiguration;
  const isImage = activeConfiguration.kind === 'image';
  const activePromptMode = activeConfiguration.promptMode ?? 'managed';
  if (
    configuredAgent.mode === 'pure' &&
    (isImage ||
      activePromptMode !== 'raw' ||
      activeConfiguration.tools.length > 0 ||
      activeConfiguration.mcpNamespaces?.length ||
      activeConfiguration.initialInstructions?.length)
  ) {
    fail('SESSION_BUSY', 'Wait for the current turn before switching to pure mode.', true);
  }
  if (
    configuredAgent.mode === 'pure' &&
    activeConfiguration.instructions !== configuredAgent.instructions.trim()
  ) {
    fail(
      'SESSION_BUSY',
      'Wait for the current turn before changing instructions in pure mode.',
      true,
    );
  }
  if (configuredAgent.mode !== 'pure' && activePromptMode === 'raw') {
    fail('SESSION_BUSY', 'Wait for the current turn before leaving pure mode.', true);
  }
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
  const grantedFiles = scope.authorizedFileEntryIds ?? [];
  const inheritedFiles = scope.inheritedFileEntryIds ?? [];
  const resources = createTurnResourceLedger(
    inputFiles,
    [...new Set([...grantedFiles, ...inheritedFiles, ...referencedFileEntryIds])],
    availableFiles,
  );
  const agent = { ...configuredAgent, model, options };
  const documentParserMode = dependencies.documentParserMode();
  const basePlan = {
    agent,
    modelSource: overrides.modelSource,
    ...(session.workspaceFolderId ? { workspaceFolderId: session.workspaceFolderId } : {}),
    documentParserMode,
    hasMessages: true,
    history,
    runtimeContextCheckpoint: null,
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
  const policy = resolveTurnToolPolicy(
    agent.mode,
    runtime.descriptor.capabilities,
    modelPreflight,
    scope,
  );
  assertSkillRequestSupported(dependencies, parsed, policy.canUseStandardTools);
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
  const { tools, webTools } = activeConfiguration;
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
    tools,
  );
  const { model: inferenceModel, autoRouting } = await resolveTurnInferenceAndAutoRouting({
    dependencies,
    agent,
    history,
    inputParts: parts,
    runtimeContentAttachments,
    tools,
    signal,
  });
  const inferenceSnapshot = createAgentInferenceSnapshot({
    model: inferenceModel,
    options,
    tools,
  });
  return {
    ...basePlan,
    ...(autoRouting ? { autoRouting } : {}),
    ...(scope.delegated ? { delegated: true } : {}),
    ...(scope.readOnlyTools ? { readOnlyTools: true } : {}),
    ...(grantedFiles.length ? { authorizedFileEntryIds: grantedFiles } : {}),
    ...(inheritedFiles.length ? { inheritedFileEntryIds: inheritedFiles } : {}),
    inferenceSnapshot,
    modelPreflight,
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
  const overrides = resolveTurnOverrides(parsed, session, configuredAgent);
  const modelSource = scope.recovering ? scope.modelSource : overrides.modelSource;
  const agent = applyTurnOverrides(configuredAgent, overrides);
  if (
    scope.readOnlyTools &&
    (parsed.imageGeneration || parsed.skillIds?.length || parsed.skillAction)
  )
    fail(
      'CAPABILITY_UNSUPPORTED',
      'Multi-model replies support chat models without Skills or image generation.',
    );
  assertModeRequestSupported(agent, parsed);
  const usageAttribution = createTurnUsageAttribution(agent);
  const runtime = dependencies.runtime;
  const { availableFiles, inputFiles, parts } = await resolveTurnManagedInput(
    dependencies,
    parsed.parts,
    storedTurnContext.history,
    signal,
  );
  const inherited = dependencies.inheritedTask?.(parsed.sessionId);
  let forkOrigin: { parentId: string; through: string } | undefined;
  if (inherited?.fork) {
    const origin = await dependencies.store.getMessage?.(inherited.parentId, inherited.originId);
    if (origin?.parentId) forkOrigin = { parentId: inherited.parentId, through: origin.parentId };
  }
  const delegatedFiles = [
    ...new Set([...(scope.authorizedFileEntryIds ?? []), ...(inherited?.fileEntryIds ?? [])]),
  ];
  const inheritedForkFiles = [
    ...new Set([
      ...(scope.inheritedFileEntryIds ?? []),
      ...(inherited?.inheritedFileEntryIds ?? []),
    ]),
  ];
  const extraFiles = [...new Set([...delegatedFiles, ...inheritedForkFiles])];
  let mergedAvailableFiles = availableFiles;
  if (extraFiles.length > 0) {
    const missingIds = extraFiles
      .map((id) => FileEntryIdSchema.safeParse(id))
      .flatMap((result) =>
        result.success && !availableFiles.has(result.data) ? [result.data] : [],
      );
    if (missingIds.length > 0) {
      const resolved = await raceAbort(dependencies.files.resolveAvailable(missingIds), signal);
      mergedAvailableFiles = new Map([...availableFiles, ...resolved]);
    }
  }
  const sharedFiles = delegatedFiles.flatMap((id) => {
    const parsedId = FileEntryIdSchema.safeParse(id);
    if (!parsedId.success) return [];
    const resolved = mergedAvailableFiles.get(parsedId.data);
    return resolved ? [resolved] : [];
  });
  const resources = createTurnResourceLedger(
    inputFiles,
    [...new Set([...extraFiles, ...storedTurnContext.referencedFileEntryIds])],
    mergedAvailableFiles,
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
    if (agent.mode !== 'standard') {
      fail(
        'CAPABILITY_UNSUPPORTED',
        `${agent.mode === 'pure' ? 'Pure' : 'Minimal'} mode requires a chat model.`,
      );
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
        runtimeContextCheckpoint,
        contextTokensStale,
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
  const policy = resolveTurnToolPolicy(
    agent.mode,
    runtime.descriptor.capabilities,
    modelPreflight,
    scope,
  );
  assertSkillRequestSupported(dependencies, parsed, policy.canUseStandardTools);

  const readContent =
    policy.canUseStandardTools && resources.availableFiles.size > 0
      ? createReadFileContentReader(dependencies.files, documentParserMode)
      : undefined;
  // Only an approved service_connect can refresh its server between requests.
  // All other changes wait for the next turn. The catalog closes over
  // this turn's resource ledger, never a global file surface. System capability
  // resolution remains optional; configured MCP binding resolution fails closed.
  const workspaceTargets = new Map<string, RuntimeTool>();
  let systemTools: readonly RuntimeTool[] = [];
  let configuredTools: readonly RuntimeTool[] = [];
  let discoveredNamespaces: readonly RuntimeMcpNamespace[] = [];
  let skillTools: readonly RuntimeTool[] = [];
  let discoveredGuides: TurnPlan['pluginGuides'] = [];
  let skills: TurnSkillPlan = EMPTY_TURN_SKILL_PLAN;
  let systemCapabilitiesAll = false;
  let mcpCapabilitiesAll = false;
  const failedMcpServerIds = new Set<string>();
  const toolDiscoveryWarnings: string[] = [];
  let receipts: ReturnType<typeof latestSkillActivations> = [];
  const approvedOperationReads =
    policy.canUseStandardTools && !scope.delegated && !scope.readOnlyTools
      ? (scope.approvedOperationReads ?? new Map<FileEntryId, ApprovedOperationRead>())
      : undefined;
  const approvedLibraryReads = policy.canUseStandardTools
    ? (scope.approvedLibraryReads ?? new Set<string>())
    : undefined;
  if (policy.canUseStandardTools) {
    // Read prior Skill receipts only when this turn can use tools and Skills.
    if (dependencies.skills && policy.canUseSkills) {
      const [inheritedActivations, ownActivations] = await Promise.all([
        forkOrigin
          ? raceAbort(
              dependencies.store.loadSkillActivations(forkOrigin.parentId, forkOrigin.through),
              signal,
            )
          : Promise.resolve([]),
        raceAbort(dependencies.store.loadSkillActivations(parsed.sessionId, scope.through), signal),
      ]);
      receipts = latestSkillActivations([...inheritedActivations, ...ownActivations]);
    }
    const resolveSystemTools = async () => {
      try {
        const dispatchedDesktopSessions = scope.delegated
          ? []
          : await raceAbort(
              dependencies.store.loadDispatchedDesktopSessions?.(parsed.sessionId, scope.through) ??
                [],
              signal,
            ).catch((error: unknown) => {
              signal.throwIfAborted();
              logger.warn('Failed to restore dispatched desktop sessions', error as Error);
              return [];
            });
        systemTools = await raceAbort(
          dependencies.systemCapabilities.getTools({
            workspaceTargets,
            sessionId: parsed.sessionId,
            workspaceFolderId: session.workspaceFolderId ?? null,
            agentId: agent.id,
            delegated: scope.delegated,
            readOnlyTools: scope.readOnlyTools,
            approvedOperationReads,
            approvedLibraryReads,
            askUser: dependencies.askUser,
            model: agent.model,
            modelSource,
            acceptsImages: modelPreflight.inputModalities.includes('image'),
            resources,
            dispatchedDesktopSessions,
            documentParserMode,
            readContent,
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
            ...(scope.delegated && scope.readOnlyTools ? [{ readOnly: true }] : []),
          ),
          signal,
        );
        configuredTools = configured.tools;
        discoveredNamespaces = configured.mcpNamespaces ?? [];
        for (const serverId of configured.unavailableServerIds ?? []) {
          failedMcpServerIds.add(serverId);
        }
        if (policy.canUseSkills) discoveredGuides = configured.pluginGuides;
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
  if (policy.canUseSkills) {
    const inheritedSkillIds = [
      ...new Set([...(scope.inheritedSkillIds ?? []), ...(inherited?.inheritedSkillIds ?? [])]),
    ];
    skills = await resolveTurnSkills(
      dependencies,
      agent,
      parsed.skillIds ?? [],
      receipts,
      signal,
      inheritedSkillIds,
    );
    const live = scope.liveSkills?.agentId === agent.id ? scope.liveSkills : undefined;
    const offers =
      !scope.delegated &&
      !parsed.skillAction &&
      !skills.selected.length &&
      skills !== EMPTY_TURN_SKILL_PLAN
        ? await resolveBuiltInOffers(
            dependencies,
            agent.id,
            parsed.sessionId,
            BUILT_IN_SKILL_NAMES.filter(
              (name) =>
                (!scope.recovering || live?.offers.some((offer) => offer.name === name)) &&
                !skills.scope.entries.some((entry) => entry.name === name) &&
                systemTools.some((tool) => canSuggestBuiltInSkill(tool, name)) &&
                matchesBuiltInSkillInput(name, parsed.parts),
            ),
            signal,
            live?.offers,
          )
        : [];
    for (const offer of offers) systemTools = withBuiltInSkillOffer(systemTools, offer);
    const expanding = createExpandingSkillScope(skills.scope);
    skills = {
      ...skills,
      scope: expanding.scope,
      findAndInstall: parsed.skillAction === 'find-and-install',
      create: parsed.skillAction === 'create',
    };
    if (skills.scope.entries.length > 0 || (!scope.delegated && dependencies.skillWorkflow)) {
      const loaded = [...skills.selected, ...(skills.active?.values() ?? [])];
      const budget: SkillInstructionBudget =
        live?.budget ??
        new Map(
          loaded.map(({ entry, instructions }) => [
            entry.id,
            { contentHash: entry.contentHash, characters: [...instructions].length },
          ]),
        );
      const current = live ?? {
        agentId: agent.id,
        budget,
        offers: offers.map(({ name, id, contentHash, checkLibrary }) => ({
          name,
          id,
          contentHash,
          checkLibrary,
        })),
      };
      skills.live = current;
      const source = dependencies.skills;
      const language = dependencies.appLanguage?.() ?? 'en-US';
      skillTools = createSkillTools(skills.scope, {
        budget,
        exposure: {
          hasDiscoverableSkills:
            skills.scope.entries.some((entry) => entry.invocation.modelInvocable) ||
            offers.length > 0,
          catalogTruncated: isSkillCatalogTruncated(skills.scope.entries),
          hasActiveSkills: loaded.length > 0,
        },
        explicitSkillIds: [
          ...skills.selected.map(({ entry }) => entry.id),
          ...receipts
            .filter(
              (receipt) =>
                receipt.origin === 'explicit' && isSkillActivationCurrent(receipt, skills.scope),
            )
            .map((receipt) => receipt.skillId),
        ],
        suggestions: source
          ? offers.map((offer) => ({
              ...offer,
              language,
              askUser: dependencies.askUser,
              async claim(signal: AbortSignal) {
                // Take the turn's single question before yielding, including across tool refreshes.
                if (!current.offers.length) return false;
                current.offers = [];
                return offer.claim(signal);
              },
              async refresh(signal: AbortSignal) {
                const fresh = await source.resolve({ agentId: agent.id, signal });
                return expanding.include(fresh, offer.id, offer.contentHash);
              },
            }))
          : [],
        ...(!scope.delegated && dependencies.skillWorkflow && source
          ? {
              adaptation: {
                workflow: dependencies.skillWorkflow,
                source,
                context: { agentId: agent.id },
                tools: [...systemTools, ...configuredTools],
                askUser: dependencies.askUser,
                language,
                replace: expanding.replace,
              },
            }
          : {}),
      });
    }
    if (!scope.delegated && dependencies.skillWorkflow && dependencies.skills) {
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
  if (policy.canUseMinimalWebTools) {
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
  let { tools, pluginGuides, mcpNamespaces } = selectTurnTools(
    {
      tools: [...systemTools, ...configuredTools, ...skillTools],
      pluginGuides: discoveredGuides,
      mcpNamespaces: discoveredNamespaces,
    },
    agent.toolApprovalMode,
    scope,
  );
  const workflows: PluginWorkflow[] = [
    ...(policy.canUseStandardTools && !scope.delegated
      ? [getOpenUIWorkflow(), getFileWorkflow()]
      : []),
    ...getPluginWorkflows(pluginGuides),
  ];
  let workflowInstructions: TurnPlan['workflowInstructions'] = [];
  if (workflows.length > 0) {
    tools = [...requireLoadedWorkflows(tools, workflows), createLoadWorkflowTool(workflows)];
    const [inheritedLoads, ownLoads] = await Promise.all([
      forkOrigin
        ? raceAbort(
            dependencies.store.loadWorkflowLoads(forkOrigin.parentId, forkOrigin.through),
            signal,
          )
        : Promise.resolve([]),
      raceAbort(dependencies.store.loadWorkflowLoads(parsed.sessionId, scope.through), signal),
    ]);
    const inheritedWorkflowIds = [
      ...new Set([
        ...(scope.inheritedWorkflowIds ?? []),
        ...(inherited?.inheritedWorkflowIds ?? []),
      ]),
    ];
    workflowInstructions = restoreLoadedWorkflows(workflows, [
      ...new Set([...inheritedLoads, ...inheritedWorkflowIds, ...ownLoads]),
    ]);
  }
  bindWorkspaceTargets(workspaceTargets, tools, pluginGuides);
  const hasSubagentHistory =
    policy.canUseSubagents && dependencies.store.subagents?.list
      ? (await raceAbort(dependencies.store.subagents.list(parsed.sessionId), signal)).length > 0
      : false;
  if (
    !scope.delegated &&
    !scope.readOnlyTools &&
    policy.canUseStandardTools &&
    !session.workspaceFolderId &&
    !mergedAvailableFiles.size &&
    !parsed.skillAction &&
    !skills.selected.length &&
    !skills.active?.size &&
    // A conditional guide follows tool discovery and must not make those tools eager.
    workflowInstructions.every((section) => section.whenOffered) &&
    parsed.parts.every((part) => part.type === 'text')
  ) {
    tools = deferResourceTools(tools);
  }
  // Prime explicitly requested deferred tools after every policy filter so priming never widens access.
  if (scope.primedTools?.length) {
    const primed = new Set(scope.primedTools);
    tools = tools.map((tool) =>
      (tool.deferred ?? tool.ref.source === 'mcp') && primed.has(tool.providerName)
        ? { ...tool, deferred: false }
        : tool,
    );
  }
  const resolvedWebTools = runtime.descriptor.capabilities.tools
    ? await raceAbort(Promise.resolve(dependencies.webTools?.()), signal)
    : undefined;
  const webTools = resolveTurnWebTools(agent.mode, resolvedWebTools);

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
    tools,
    readContent,
  );

  const { model: inferenceModel, autoRouting } = await resolveTurnInferenceAndAutoRouting({
    dependencies,
    agent,
    history: storedTurnContext.history,
    inputParts: parts,
    runtimeContentAttachments,
    tools,
    signal,
  });
  const inferenceSnapshot = createAgentInferenceSnapshot({
    model: inferenceModel,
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
    modelSource,
    ...(autoRouting ? { autoRouting } : {}),
    ...(session.workspaceFolderId ? { workspaceFolderId: session.workspaceFolderId } : {}),
    documentParserMode,
    hasMessages: storedTurnContext.hasMessages,
    history: storedTurnContext.history,
    inferenceSnapshot,
    inputParts: parts,
    modelPreflight,
    ...(scope.delegated ? { delegated: true } : {}),
    ...(scope.readOnlyTools ? { readOnlyTools: true } : {}),
    ...(delegatedFiles.length ? { authorizedFileEntryIds: delegatedFiles } : {}),
    ...(inheritedForkFiles.length ? { inheritedFileEntryIds: inheritedForkFiles } : {}),
    ...(sharedFiles.length ? { sharedFiles } : {}),
    ...(policy.canUseSubagents ? { subagents: true } : {}),
    ...(hasSubagentHistory ? { hasSubagentHistory: true } : {}),
    resources,
    ...(approvedOperationReads ? { approvedOperationReads } : {}),
    ...(approvedLibraryReads ? { approvedLibraryReads } : {}),
    runtimeContextCheckpoint,
    ...(contextTokensStale ? { contextTokensStale: true } : {}),
    runtimeContentAttachments,
    sessionTitle: session.name,
    tools,
    mcpNamespaces,
    webTools,
    toolDiscoveryWarnings,
    ...(policy.canUseStandardTools &&
    !scope.delegated &&
    !scope.readOnlyTools &&
    !session.workspaceFolderId &&
    systemTools.length &&
    dependencies.systemCapabilities?.supportsWorkspace?.()
      ? { canSelectWorkspace: true }
      : {}),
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
  const modelSource: TurnPlan['modelSource'] = parsed.modelId
    ? 'turn'
    : sessionModel
      ? 'session'
      : 'agent';
  return {
    modelId: overrideModelId,
    modelSource,
    reasoningEffort:
      !parsed.reasoningEffortModelId || parsed.reasoningEffortModelId === resolvedModelId
        ? parsed.reasoningEffort
        : undefined,
  };
}

function assertModeRequestSupported(
  agent: AgentDefinition,
  parsed: AgentSubmitMessageInput | AgentStartSessionInput,
) {
  if (agent.mode === 'standard') return;
  const label = agent.mode === 'pure' ? 'Pure' : 'Minimal';
  if (parsed.skillIds?.length || parsed.skillAction) {
    fail('CAPABILITY_UNSUPPORTED', `${label} mode does not support Skills.`);
  }
  if (parsed.imageGeneration) {
    fail('CAPABILITY_UNSUPPORTED', `${label} mode does not support image generation.`);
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

async function resolveTurnInferenceAndAutoRouting({
  dependencies,
  agent,
  history,
  inputParts,
  runtimeContentAttachments,
  tools,
  signal,
}: {
  dependencies: TurnPreparationDependencies;
  agent: AgentDefinition;
  history: readonly AgentMessageView[];
  inputParts: readonly AgentInputPart[];
  runtimeContentAttachments: RuntimeAttachmentContents;
  tools: readonly RuntimeTool[];
  signal: AbortSignal;
}): Promise<{
  model: Awaited<ReturnType<AgentInferenceModelResolver>>;
  autoRouting?: AutoModelRoutingInput;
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
  if (!cloudState.autoPolicy?.enabled) {
    fail('EXECUTION_UNAVAILABLE', 'Cherry Cloud auto model is currently unavailable.');
  }
  const identityKey = cloud.getAutoIdentityKey?.() ?? 'guest';
  const epoch = cloud.getAutoModelEpoch?.() ?? 0;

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
  const autoRouting: AutoModelRoutingInput = {
    identityKey,
    epoch,
    sendsFiles,
    reasoningPreference: mapReasoningEffortToAutoPreference(agent.options.reasoningEffort),
    ...(agent.options.maxOutputTokens !== undefined
      ? { maxOutputTokens: agent.options.maxOutputTokens }
      : {}),
  };
  // Early-exit pre-submit gate protects drafts using immediate input size; Pi routes once with real history.
  const eligible = hasEligibleAutoModelCandidate({
    policy: cloudState.autoPolicy,
    cloudState,
    requirements: {
      actionKind: 'agent',
      estimatedInputTokens: estimateImmediateInputTokens(inputParts, runtimeContentAttachments),
      sendsFiles: autoRouting.sendsFiles,
      reasoningPreference: autoRouting.reasoningPreference,
      ...(autoRouting.maxOutputTokens !== undefined
        ? { maxOutputTokens: autoRouting.maxOutputTokens }
        : {}),
      sendsImages,
      hasTools: tools.length > 0,
    },
  });
  if (!eligible) {
    fail(
      'CAPABILITY_UNSUPPORTED',
      'No Cherry Cloud auto model candidate satisfies the requirements of this turn.',
    );
  }
  return {
    model: {
      uniqueModelId: createUniqueModelId(CLOUD_PROVIDER_ID, CLOUD_AUTO_MODEL_ID),
      providerId: CLOUD_PROVIDER_ID,
      modelId: CLOUD_AUTO_MODEL_ID,
      name: cloudState.autoPolicy.auto_model.display_name,
    },
    autoRouting,
  };
}

function estimateImmediateInputTokens(
  inputParts: readonly AgentInputPart[],
  runtimeContentAttachments: RuntimeAttachmentContents,
): number {
  let tokens = 0;
  for (const part of inputParts) {
    if (part.type === 'text') {
      tokens += estimateAutoTextTokens(part.text);
    } else {
      const attachment = runtimeContentAttachments.get(part.fileEntryId);
      if (attachment?.type === 'text-attachment') {
        tokens += estimateAutoTextTokens(attachment.text);
      } else if (attachment?.type === 'document-attachment') {
        tokens +=
          estimateAutoTextTokens(JSON.stringify({ ...attachment, images: undefined }) ?? '') +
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
    | 'runtimeContextCheckpoint'
    | 'contextTokensStale'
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
    runtimeContentAttachments: new Map(),
    tools: [],
    mcpNamespaces: [],
    pluginGuides: [],
    workflowInstructions: [],
    skills: EMPTY_TURN_SKILL_PLAN,
    toolDiscoveryWarnings: [],
    userParts: basePlan.inputParts.map((part, index): AgentMessagePart =>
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

async function resolveBuiltInOffers(
  deps: TurnPreparationDependencies,
  agentId: string,
  sessionId: string,
  names: readonly BuiltInSkillName[],
  signal: AbortSignal,
  previous?: LiveTurnSkills['offers'],
): Promise<BuiltInSkillOffer[]> {
  const workflow = deps.skillWorkflow;
  if (!names.length || !workflow || deps.inheritedTask?.(sessionId)) return [];
  const offers = await Promise.all(
    names.map(async (name) => {
      try {
        const offer = await raceAbort(workflow.getBuiltInOffer(agentId, name), signal);
        if (offer?.name !== name) return null;
        if (
          previous &&
          !previous.some(
            (original) =>
              original.name === name &&
              original.id === offer.id &&
              original.contentHash === offer.contentHash &&
              (original.checkLibrary || !offer.checkLibrary),
          )
        )
          return null;
        return offer;
      } catch (error) {
        signal.throwIfAborted();
        logger.warn('Skipping the optional built-in Skill suggestion', error as Error);
        return null;
      }
    }),
  );
  const available = offers.filter((offer) => offer !== null);
  if (!available.length || !deps.store.subagents) return available;
  try {
    return (await raceAbort(deps.store.subagents.parentId(sessionId), signal)) ? [] : available;
  } catch (error) {
    signal.throwIfAborted();
    logger.warn('Skipping suggestions without a verified parent session', error as Error);
    return [];
  }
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
  inheritedSkillIds: readonly string[] = [],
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
  const inheritedActivations: SkillActivation[] = inheritedSkillIds.flatMap((skillId) => {
    const entry = scope.entries.find((candidate) => candidate.id === skillId);
    return entry
      ? [
          {
            skillId: entry.id,
            name: entry.name,
            contentHash: entry.contentHash,
            origin: 'automatic' as const,
          },
        ]
      : [];
  });
  const active = new Map<string, { entry: SkillTurnEntry; instructions: string }>();
  for (const activation of [...inheritedActivations, ...activations].toReversed()) {
    if (selected.length + active.size >= SKILL_ACTIVE_MAX_ENTRIES) break;
    if (
      active.has(activation.skillId) ||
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

// Keep the admitted file ledger, user choices and other connections pinned. A reconnected
// plugin must pass the same workflow and approval gates as on the next user submission.
export async function refreshConnectedServer(
  dependencies: TurnPreparationDependencies,
  plan: TurnPlan,
  serverId: string,
  signal: AbortSignal,
) {
  if (
    plan.delegated ||
    plan.readOnlyTools ||
    plan.agent.mode !== 'standard' ||
    !plan.tools.some(
      (t) =>
        t.ref.source === 'builtin' &&
        t.ref.capabilityId === 'service_connect' &&
        t.approval !== 'deny',
    )
  )
    return;
  const agent = await dependencies.agents.getAgent(
    plan.agent.id,
    plan.inferenceSnapshot.model.uniqueModelId,
  );
  if (agent?.mode !== 'standard' || agent.toolApprovalMode !== plan.agent.toolApprovalMode) return;
  const current = await dependencies.runtimeTools.resolve(
    agent.id,
    undefined,
    signal,
    plan.workspaceFolderId ?? null,
    { serverId },
  );
  signal.throwIfAborted();
  if (current.unavailableServerIds?.includes(serverId)) return;
  const selected = selectTurnTools(
    {
      tools: current.tools.filter(
        (t) => t.ref.source === 'mcp' && t.ref.serverId === serverId && t.approval !== 'deny',
      ),
      pluginGuides: current.pluginGuides.filter((g) => g.serverId === serverId),
      mcpNamespaces: current.mcpNamespaces?.filter((n) => n.serverId === serverId) ?? [],
    },
    agent.toolApprovalMode,
    plan,
  );
  if (!selected.tools.length) return;
  const pluginGuides = [
    ...plan.pluginGuides.filter((g) => g.serverId !== serverId),
    ...selected.pluginGuides,
  ];
  const workflows = [getOpenUIWorkflow(), getFileWorkflow(), ...getPluginWorkflows(pluginGuides)];
  const tools = requireLoadedWorkflows(selected.tools, workflows);
  const retained = plan.tools.filter((t) => t.ref.source !== 'mcp' || t.ref.serverId !== serverId);
  const names = new Set(retained.map((t) => t.providerName));
  if (tools.some((t) => names.has(t.providerName))) return;
  const remaining = plan.mcpNamespaces.filter((n) => n.serverId !== serverId);
  const mcpNamespaces = selected.mcpNamespaces.map((namespace) => {
    let name = namespace.name;
    for (let i = 2; remaining.some((n) => n.name === name); i++) name = namespace.name + '_' + i;
    return { ...namespace, name };
  });
  const next: TurnPlan = {
    ...plan,
    pluginGuides,
    mcpNamespaces: [...remaining, ...mcpNamespaces],
    tools: [
      ...retained.map((t) =>
        t.ref.source === 'builtin' && t.ref.capabilityId === LOAD_WORKFLOW_TOOL_NAME
          ? createLoadWorkflowTool(workflows)
          : t,
      ),
      ...tools,
    ],
  };
  return { next, catalog: { tools, mcpNamespaces } };
}
