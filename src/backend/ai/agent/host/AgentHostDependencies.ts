/**
 * Assembles the Mobile Agent Host's ports from application services.
 *
 * The Host itself depends only on `MobileAgentHostPorts`; this service is the
 * one place that knows which concrete data services, capability adapters, and
 * lifecycle-managed runtimes stand behind those ports. Replacing any
 * collaborator is a change here, never in the Host. The Host declares this
 * service as a dependency, so every owner listed below still stops after the
 * Host has drained its turns.
 */

import { fromByteArray } from 'base64-js';
import { resolveScheme } from 'expo-linking';
import { getLocales } from 'expo-localization';
import { AppState, Platform } from 'react-native';
import { deleteMMKV, existsMMKV } from 'react-native-mmkv';

import type { AiService } from '@/backend/ai/AiService';
import type { McpRuntimeService } from '@/backend/ai/mcp';
import type { TraceRecorder } from '@/backend/ai/observability';
import { application } from '@/backend/core/application';
import { BaseService, DependsOn, Injectable, Phase, ServicePhase } from '@/backend/core/lifecycle';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import {
  AgentSqlDatabase,
  agentDatabaseSize,
  discardAgentDatabase,
} from '@/backend/data/db/AgentSqlDatabase';
import type { PreferenceService } from '@/backend/data/preference';
import { agentGlobalSkillService } from '@/backend/data/services/agentGlobalSkill';
import { agentSessionService } from '@/backend/data/services/agentSession';
import { agentSessionMessageService } from '@/backend/data/services/agentSessionMessage';
import { agentToolBindingService } from '@/backend/data/services/agentToolBinding';
import {
  aiUsageRecordService,
  type RecordAiInvocationInput,
} from '@/backend/data/services/aiUsageRecord';
import { contentSearchService } from '@/backend/data/services/contentSearch';
import { desktopConnectionService } from '@/backend/data/services/desktopConnection';
import { fileEntryService } from '@/backend/data/services/fileEntry';
import { fileLibraryService } from '@/backend/data/services/fileLibrary';
import { mcpServerService } from '@/backend/data/services/mcpServer';
import { agentAvatarImages } from '@/backend/services/agents/agentAvatarStorage';
import { agentService } from '@/backend/services/agents/agentData';
import { createAgentAvatars } from '@/backend/services/agents/createAgentAvatars';
import type { BackgroundActivityEnvironment } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import type { BrowserRuntime } from '@/backend/services/browser';
import { fileContent } from '@/backend/services/file';
import { createNativeModelImageProcessor } from '@/backend/services/file/modelImages';
import { createInternalEntryWithPreview } from '@/backend/services/file/preview';
import { createInternalEntry, discardInternalEntries } from '@/backend/services/file/storage';
import { createJsSandbox } from '@/backend/services/jsSandbox';
import type { KeepAliveSource } from '@/backend/services/keepAlive';
import { createMcpServerMutations } from '@/backend/services/mcp/mcpServerMutations';
import { modelService } from '@/backend/services/providers/modelData';
import { providerService } from '@/backend/services/providers/providerData';
import type { RemoteAgentRuntime } from '@/backend/services/remoteAgent';
import type { ProjectRunner } from '@/backend/services/runtimePlugins';
import type { ScreenAwakeRuntime } from '@/backend/services/screenAwake';
import { skillStorage } from '@/backend/services/skills';
import type { SshRuntime } from '@/backend/services/ssh';
import type { WebSearchService } from '@/backend/services/webSearch';
import { createBackgroundTaskUrl } from '@/shared/backgroundActivity/taskLink';
import type { DocumentParserMode } from '@/shared/contracts/fileAttachment';
import type { VoiceModule } from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { LanguageVarious } from '@/shared/data/preference';
import type { UniqueModelId } from '@/shared/data/types/model';
import { imageMediaTypeFromExtension } from '@/shared/utils/imageFileTypes';
import { resolveAppLanguage } from '@/shared/utils/languages';

import { managedFileResolver } from '../resources/managedFileResolver';
import type { RuntimeImageProcessor, RuntimeTextGenerator, RuntimeWebTools } from '../runtime';
import type { AgentSessionStore } from '../sessionStore/AgentSessionStore';
import { createAgentRuntimeToolResolver } from '../tools';
import type { ApplicationToolServices } from '../tools/application';
import type { FileLibraryTrashAccess } from '../tools/file/manage';
import { createSystemCapabilitySource, type SystemCapabilitySource } from '../tools/source';
import { type AgentDefinitionSource, createAgentTableDefinitionSource } from './agentDefinitions';
import type { CloudAutoPolicyPort } from './agentHostTypes';
import { createAgentImageGeneration } from './agentImageGeneration';
import { AgentSessionNaming } from './AgentSessionNaming';
import { AgentSessionUsageRecorder } from './AgentSessionUsageRecorder';
import { createAgentInferenceModelResolver } from './inferenceSnapshot';
import type { MobileAgentHostNaming, MobileAgentHostPorts } from './MobileAgentHost';
import { createSkillScopeSource } from './skillScope';

const LEGACY_REPLAY_CACHE_ID = 'cherry-agent-replay-cache';
const logger = loggerService.withContext('AgentHostDependencies');

@Injectable('AgentHostDependencies')
@ServicePhase(Phase.PostReady)
@DependsOn([
  'AgentSessionStore',
  'AiService',
  'PreferenceService',
  'McpRuntimeService',
  'WebSearchService',
  'TraceStorageService',
  'AgentRuntime',
  'TrashRuntime',
  'KeepAliveCoordinator',
  'BackgroundActivityEnvironment',
  'SshRuntime',
  'ScreenAwakeRuntime',
  'RemoteAgentRuntime',
  'BrowserRuntime',
])
export class AgentHostDependencies extends BaseService implements MobileAgentHostPorts {
  readonly imageProcessor: RuntimeImageProcessor = createNativeModelImageProcessor();

  shouldRecoverStorage() {
    return Platform.OS === 'android' && AppState.currentState === 'active';
  }

  isForeground() {
    return AppState.currentState === 'active';
  }

  scriptSandbox() {
    const native = createJsSandbox();
    return native?.startBridge
      ? {
          fingerprint: `${Platform.OS} ${Platform.Version}`,
          startBridge: native.startBridge,
        }
      : undefined;
  }
  readonly writeToolOutput: NonNullable<MobileAgentHostPorts['writeToolOutput']> = async (
    { name, data, folderId },
    signal,
  ) => {
    const entry = await createInternalEntry(
      fileEntryService,
      {
        source: typeof data === 'string' ? 'text' : 'base64',
        data: typeof data === 'string' ? data : fromByteArray(data),
        name,
        mediaType:
          typeof data === 'string'
            ? 'text/plain'
            : imageMediaTypeFromExtension(name.split('.').at(-1)),
        provenance: 'generated',
        folderId,
      },
      signal,
    );
    return {
      ref: { kind: 'managed-file', fileEntryId: entry.id },
      name: entry.filename,
      mediaType: entry.mediaType,
      kind: 'created',
    };
  };
  readonly files = managedFileResolver;
  readonly inferenceModel = createAgentInferenceModelResolver(modelService);
  readonly cloud: CloudAutoPolicyPort = {
    getState: () => application.get('CloudRuntime').getState(),
    refreshAutoPolicy: (mode) => application.get('CloudRuntime').refreshAutoPolicy(mode),
    getAutoIdentityKey: () => application.get('CloudRuntime').getAutoIdentityKey(),
    getAutoModelEpoch: () => application.get('CloudRuntime').getAutoModelEpoch(),
  };
  readonly runtimeTools;
  readonly skills;
  readonly imageGeneration;
  readonly usage = new AgentSessionUsageRecorder();
  readonly executionLease: NonNullable<MobileAgentHostPorts['executionLease']> = (
    onInterrupt,
    sessionId,
  ) => {
    if (!sessionId) return this.keepAlive.acquire('agent.durable', onInterrupt);
    const lease = this.keepAlive.acquire('agent.session', onInterrupt, {
      deepLinkUrl: createBackgroundTaskUrl(resolveScheme({}), { kind: 'chat', sessionId }),
      title: this.backgroundEnvironment.translate('chat.backgroundReply.assistant'),
      subtitle: this.backgroundEnvironment.translate('chat.backgroundReply.preparing'),
      completedUnitCount: 0,
      totalUnitCount: 3,
    });
    if (!lease.update) return lease;
    return {
      ...lease,
      update: (progress) =>
        lease.update?.({
          ...progress,
          ...(progress.completedUnitCount !== undefined
            ? {
                subtitle: this.backgroundEnvironment.translate(
                  progress.completedUnitCount >= 2
                    ? 'chat.backgroundReply.responding'
                    : 'chat.backgroundReply.thinking',
                ),
              }
            : {}),
        }),
    };
  };
  readonly generationLease = (tag: string) => this.screenAwake.acquire(tag);
  readonly onSessionDeleted: NonNullable<MobileAgentHostPorts['onSessionDeleted']> = async (
    sessionId,
  ) => {
    await Promise.all([this.ssh?.forgetSession(sessionId), this.browser?.closeSession(sessionId)]);
  };
  readonly onTurnFinished = (sessionId: string, turnId: string) =>
    this.browser?.finish(sessionId, turnId);
  readonly durableStorage = {
    open: () => AgentSqlDatabase.open(),
    size: () => agentDatabaseSize(),
    discard: () => discardAgentDatabase(),
    notifyTranscript: (sessionId: string) =>
      publishDataApiChanges([
        '/agent-sessions',
        `/agent-sessions/${sessionId}`,
        `/agent-sessions/${sessionId}/messages`,
      ]),
  };
  readonly recordDurableUsage: NonNullable<MobileAgentHostPorts['recordDurableUsage']> = (
    _owner,
    report,
    attribution,
  ) => {
    const input: RecordAiInvocationInput = {
      completedAt: report.completedAt,
      metrics: report.metrics,
      context: {
        ...report.context,
        source: { type: 'agent', id: attribution.agentId, name: attribution.agentName, icon: null },
        messageRef: attribution.assistantMessageId
          ? { kind: 'agent-session', id: attribution.assistantMessageId }
          : null,
      },
      modality: 'language',
      requestId: report.requestId,
      usage: report.usage,
    };
    return aiUsageRecordService.recordInvocations([input]);
  };
  constructor(
    private readonly store: AgentSessionStore,
    private readonly aiService: AiService,
    private readonly preferenceService: PreferenceService,
    private readonly mcpRuntime: McpRuntimeService,
    private readonly webSearchService: WebSearchService,
    readonly traces: TraceRecorder,
    private readonly textGenerator: RuntimeTextGenerator,
    private readonly trash: FileLibraryTrashAccess,
    private readonly keepAlive: KeepAliveSource = { acquire: () => ({ release() {} }) },
    private readonly backgroundEnvironment: Pick<BackgroundActivityEnvironment, 'translate'> = {
      translate: (key) => key,
    },
    private readonly ssh?: SshRuntime,
    private readonly screenAwake: Pick<ScreenAwakeRuntime, 'acquire'> = {
      acquire: () => ({ release() {} }),
    },
    private readonly remoteAgent?: RemoteAgentRuntime,
    private readonly browser?: BrowserRuntime,
  ) {
    super();
    this.imageGeneration = createAgentImageGeneration({
      ai: aiService,
      models: modelService,
      files: this.files,
      storage: {
        createInternalEntry: (input) => createInternalEntryWithPreview(fileEntryService, input),
        discard: (entries) => discardInternalEntries(fileEntryService, entries),
      },
    });
    this.runtimeTools = createAgentRuntimeToolResolver({
      bindings: agentToolBindingService,
      servers: mcpServerService,
      getMcpRuntime: () => mcpRuntime,
    });
    this.skills = createSkillScopeSource({
      skills: agentGlobalSkillService,
      storage: skillStorage,
    });
  }

  /** Releases before Pi Durable cached per-turn model replay in MMKV; nothing reads it now. */
  protected override onReady() {
    if (existsMMKV(LEGACY_REPLAY_CACHE_ID)) {
      deleteMMKV(LEGACY_REPLAY_CACHE_ID);
    }
  }

  // Resolved on first use: both sources read the database, which is not a
  // construction-time concern for a PostReady service.
  private lazyAgents: AgentDefinitionSource | undefined;
  private lazyTools: SystemCapabilitySource | undefined;

  get agents(): AgentDefinitionSource {
    return (this.lazyAgents ??= createAgentTableDefinitionSource());
  }

  private voice: VoiceModule | undefined;
  private applicationTools?: Pick<
    ApplicationToolServices,
    'host' | 'diagnostics' | 'support' | 'providerStatus' | 'serviceSetup'
  >;

  configureApplicationTools(
    access: Pick<
      ApplicationToolServices,
      'host' | 'diagnostics' | 'support' | 'providerStatus' | 'serviceSetup'
    >,
  ) {
    this.applicationTools = access;
    this.lazyTools = undefined;
  }

  private resolveProjects: (() => ProjectRunner) | undefined;
  configureProjects(resolve: () => ProjectRunner): void {
    this.resolveProjects = resolve;
    this.lazyTools = undefined;
  }

  configureVoice(voice: VoiceModule): void {
    this.voice = voice;
    this.lazyTools = undefined;
  }

  get tools(): SystemCapabilitySource {
    const resolveProjects = this.resolveProjects;
    return (this.lazyTools ??= createSystemCapabilitySource({
      application: this.applicationTools && {
        ...this.applicationTools,
        agents: agentService,
        sessions: agentSessionService,
        messages: agentSessionMessageService,
        search: contentSearchService,
        files: fileLibraryService,
        models: modelService,
        providers: providerService,
        cloud: this.cloud,
        usage: aiUsageRecordService,
        preference: this.preferenceService,
        restore: this.trash.restore.bind(this.trash),
        language: () => this.appLanguage(),
      },
      agentConfiguration: {
        avatars: createAgentAvatars({ agents: agentService, images: agentAvatarImages }),
        bindings: agentToolBindingService,
        servers: mcpServerService,
        files: fileContent,
      },
      voice: this.voice,
      get projects() {
        return resolveProjects?.();
      },
      ai: this.aiService,
      model: modelService,
      preference: this.preferenceService,
      webSearch: this.webSearchService,
      trash: this.trash,
      browser: this.browser,
      ssh: this.ssh,
      github: (...args) => this.mcpRuntime.githubConnection(...args),
      desktopDispatch: this.remoteAgent && {
        connections: desktopConnectionService,
        remoteAgent: this.remoteAgent,
        preference: this.preferenceService,
        createTextArtifact: (input, signal) =>
          fileContent.createTextEntry(
            { ...input, provenance: 'generated', aiOperation: 'generate' },
            signal,
          ),
      },
      mcpManagement: {
        servers: mcpServerService,
        mutations: createMcpServerMutations({
          runtime: this.mcpRuntime,
          servers: mcpServerService,
        }),
      },
    }));
  }

  subagentsEnabled() {
    return this.preferenceService.readCached('agent.subagents.enabled');
  }

  workspaceContainsFile(folderId: string, fileEntryId: string) {
    return fileLibraryService.contains(folderId, fileEntryId);
  }

  async resolveSubagentModel(
    name: string,
    options?: { allowedModelIds?: readonly UniqueModelId[] | null },
  ) {
    const [models, providers] = await Promise.all([
      modelService.list({ enabled: true }),
      providerService.list({ enabled: true }),
    ]);
    const enabledProviderIds = new Set(providers.map((provider) => provider.id));
    const enabled = models.filter((model) => enabledProviderIds.has(model.providerId));
    const allowedSet = options?.allowedModelIds ? new Set(options.allowedModelIds) : null;
    const pool = allowedSet ? enabled.filter((model) => allowedSet.has(model.id)) : enabled;

    const exact = pool.find((model) => model.id === name);
    if (exact) return exact.id;
    const matches = pool.filter((model) => model.modelId === name || model.name === name);
    if (matches.length === 1) return matches[0]!.id;
    if (matches.length > 1) {
      const suggestions = matches.slice(0, 10).map((m) => m.id);
      throw new Error(
        `Specify an enabled model by its unique provider::model ID. Available: ${suggestions.join(', ')}.`,
      );
    }

    if (
      allowedSet &&
      enabled.some((model) => model.id === name || model.modelId === name || model.name === name)
    ) {
      const sample = pool.slice(0, 10).map((model) => model.id);
      throw new Error(
        sample.length
          ? `Model "${name}" is not in this Agent's allowed pool. Allowed enabled models: ${sample.join(', ')}.`
          : `Model "${name}" is not in this Agent's allowed pool.`,
      );
    }

    const query = name.toLowerCase();
    const candidates = pool
      .filter(
        (model) =>
          model.id.toLowerCase().includes(query) ||
          model.modelId.toLowerCase().includes(query) ||
          model.name.toLowerCase().includes(query),
      )
      .slice(0, 10);
    const suggestions = (candidates.length ? candidates : pool.slice(0, 10)).map((m) => m.id);
    throw new Error(
      suggestions.length
        ? `Specify an enabled model by its unique provider::model ID. Available: ${suggestions.join(', ')}.`
        : 'Specify an enabled model by its unique provider::model ID.',
    );
  }

  appLanguage(): LanguageVarious {
    return resolveAppLanguage(
      this.preferenceService.readCached('app.language'),
      getLocales().map((locale) => locale.languageTag),
    );
  }

  documentParserMode(): DocumentParserMode {
    return this.preferenceService.readCached('file.document_parser.mode');
  }

  async webTools(): Promise<RuntimeWebTools> {
    const [clientSearchAvailable, clientFetchAvailable] = await Promise.all([
      this.webSearchService.isConfigured('searchKeywords'),
      this.webSearchService.isConfigured('fetchUrls'),
    ]);
    return {
      modelTools: this.preferenceService.readCached('chat.web_search.model_tools'),
      clientSearchAvailable,
      clientFetchAvailable,
    };
  }

  naming(signal: AbortSignal): MobileAgentHostNaming {
    return new AgentSessionNaming({
      ai: this.textGenerator,
      appLanguage: () => this.appLanguage(),
      getCloudState: () => application.get('CloudRuntime').getState(),
      model: modelService,
      onUsage: async (report) => {
        try {
          await aiUsageRecordService.recordInvocation({
            ...report,
            context: { ...report.context, source: null, messageRef: null },
            modality: 'language',
          });
        } catch {
          logger.warn('Failed to record session naming usage');
        }
      },
      preference: this.preferenceService,
      provider: providerService,
      signal,
      store: this.store,
    });
  }
}
