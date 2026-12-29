import type { KeepAliveLease } from '@/backend/services/keepAlive';
import type { CloudAutoPolicyPort } from '@/shared/contracts/cloud';
import type { DocumentParserMode } from '@/shared/contracts/fileAttachment';
import type { LanguageVarious } from '@/shared/data/preference';

import type { TraceRecorder } from '../../observability';
import type { ManagedFileResolver } from '../resources/managedFileResolver';
import type {
  RuntimeSqlDatabase,
  RuntimeExecutionPorts,
  RuntimeImageProcessor,
  RuntimeScriptSandbox,
  RuntimeUsageOwner,
  RuntimeUsageReport,
  RuntimeWebTools,
} from '../runtime';
import type { AgentRuntimeToolResolver } from '../tools';
import type { SystemCapabilitySource } from '../tools/source';
import type { AgentDefinitionSource } from './agentDefinitions';
import type { AgentImageGenerationPort } from './agentImageGeneration';
import type { AgentSessionNaming } from './AgentSessionNaming';
import type { AgentSessionUsageRecorder } from './AgentSessionUsageRecorder';
import type { AgentInferenceModelResolver } from './inferenceSnapshot';
import type { SkillScopeSource } from './skillScope';

export type { CloudAutoPolicyPort };

export type MobileAgentHostNaming = Pick<
  AgentSessionNaming,
  'drain' | 'maybeRenameFromConversationSummary' | 'maybeRenameFromFirstUserMessage'
>;

/**
 * Everything the Host needs from the application, as narrow ports. Production
 * assembles them in `AgentHostDependencies`; tests hand in fakes. The Host
 * never constructs a collaborator itself.
 */
export type MobileAgentHostPorts = {
  subagentsEnabled?(): boolean;
  resolveSubagentModel?(
    name: string,
    options?: {
      allowedModelIds?: readonly import('@/shared/data/types/model').UniqueModelId[] | null;
    },
  ): Promise<import('@/shared/data/types/model').UniqueModelId>;
  workspaceContainsFile?(folderId: string, fileEntryId: string): Promise<boolean>;
  scriptSandbox?(): RuntimeScriptSandbox | undefined;
  imageProcessor?: RuntimeImageProcessor;
  writeToolOutput?(
    /** `folderId` is the turn's workspace; outputs land beside the Agent's other writes. */
    output: { name: string; data: string | Uint8Array; folderId: string | null },
    signal: AbortSignal,
  ): ReturnType<NonNullable<RuntimeExecutionPorts['writeToolOutput']>>;
  executionLease?(
    onInterrupt: (reason: Error) => void | Promise<void>,
    sessionId?: string,
  ): KeepAliveLease;
  /** Screen-awake demand for user-visible generation; independent of background execution. */
  generationLease?(tag: string): { release(): void };
  shouldRecoverStorage?(): boolean;
  isForeground?(): boolean;
  /** Supplied by data composition; the Host never imports SQLite or Pi storage. */
  durableStorage?: {
    open(): Promise<RuntimeSqlDatabase>;
    /** Bytes of the closed or open working-copy file, including SQLite sidecars. */
    size(): number;
    /** Deletes the working-copy file; called only while the runtime is closed. */
    discard(): void;
    notifyTranscript(sessionId: string): void;
  };
  currentAnalyticsConsentId?(): string | undefined;
  /** True only after commit, including replay of a previously recorded request. */
  recordDurableUsage?(
    owner: RuntimeUsageOwner,
    report: RuntimeUsageReport,
    attribution: {
      agentId: string;
      agentName: string | null;
      assistantMessageId: string | null;
    },
  ): Promise<boolean>;
  agents: AgentDefinitionSource;
  appLanguage: () => LanguageVarious;
  documentParserMode: () => DocumentParserMode;
  files: ManagedFileResolver;
  inferenceModel: AgentInferenceModelResolver;
  imageGeneration?: AgentImageGenerationPort;
  /** Bound to the Host's lifecycle signal so stopping the Host aborts naming. */
  naming(signal: AbortSignal): MobileAgentHostNaming;
  runtimeTools: AgentRuntimeToolResolver;
  skills?: SkillScopeSource;
  usage: Pick<AgentSessionUsageRecorder, 'drain' | 'record'>;
  tools: SystemCapabilitySource;
  webTools?(): Promise<RuntimeWebTools>;
  cloud?: CloudAutoPolicyPort;
  onTurnFinished?(sessionId: string, turnId: string): void;
  /** User-initiated text reply committed to the transcript. No message data leaves the Host. */
  onReplyCompleted?(): void;
  onSessionDeleted?(sessionId: string): Promise<void> | void;
  traces?: TraceRecorder;
};
