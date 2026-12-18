export type SshCodingAgentEngineId =
  | 'claude-code'
  | 'codex'
  | 'gemini-cli'
  | 'opencode'
  | 'qwen-code'
  | 'acp';

export type SshCodingAgentPermissionMode = 'ask' | 'auto-edit' | 'plan' | 'read-only';

export type SshCodingAgentReasoningEffort = 'low' | 'medium' | 'high' | 'max';

export type SshCodingAgentAuthStatus = 'authenticated' | 'needs-login' | 'unknown';

export type SshCodingAgentSupervisorKind = 'tmux' | 'nohup';

export type SshCodingAgentLifecycleState =
  | 'starting'
  | 'running'
  | 'awaiting-approval'
  | 'awaiting-input'
  | 'idle'
  | 'completed'
  | 'failed'
  | 'stopped';

export type SshCodingAgentSlashCommand = {
  name: string;
  description: string;
  argumentHint?: string;
  supportsInSession: boolean;
};

export type SshCodingAgentEngineCapabilities = {
  streaming: boolean;
  reasoning: boolean;
  reasoningEfforts: readonly SshCodingAgentReasoningEffort[];
  permissionModes: readonly SshCodingAgentPermissionMode[];
  acpNative: boolean;
  resumeSession: boolean;
  steer: boolean;
  approvals: boolean;
  queue: boolean;
  cancel: boolean;
  fileDiffs: boolean;
  slashCommands: readonly SshCodingAgentSlashCommand[];
};

export type SshCodingAgentEngineSummary = {
  id: SshCodingAgentEngineId;
  displayName: string;
  defaultBinary: string;
  authHint: string;
  installHint: string;
  capabilities: SshCodingAgentEngineCapabilities;
};

export type SshCodingAgentProbedEngine = {
  engineId: SshCodingAgentEngineId;
  installed: boolean;
  binaryPath: string | null;
  version: string | null;
  authStatus: SshCodingAgentAuthStatus;
  authDetail: string | null;
};

export type SshCodingAgentGitRepoInfo = {
  isGitRepo: boolean;
  rootPath: string | null;
  branch: string | null;
  dirty: boolean | null;
};

export type SshCodingAgentHostProbeReport = {
  probedAt: string;
  workingDirectory: string;
  hostname: string | null;
  os: string | null;
  shell: string | null;
  tmuxAvailable: boolean;
  nohupAvailable: boolean;
  git: SshCodingAgentGitRepoInfo;
  engines: readonly SshCodingAgentProbedEngine[];
};

export type SshCodingAgentFileDiff = {
  path: string;
  kind: 'create' | 'modify' | 'delete' | 'rename';
  oldPath?: string;
  unifiedDiff: string;
  additions: number;
  deletions: number;
};

export type SshCodingAgentToolState = 'streaming' | 'input-ready' | 'completed' | 'failed';

export type SshCodingAgentToolCall = {
  id: string;
  name: string;
  title?: string;
  state: SshCodingAgentToolState;
  input?: unknown;
  output?: unknown;
  diff?: SshCodingAgentFileDiff;
  errorText?: string;
};

export type SshCodingAgentQuestionOption = {
  id: string;
  label: string;
  description?: string;
};

export type SshCodingAgentQuestionItem = {
  id: string;
  header?: string;
  question: string;
  multiple?: boolean;
  options: readonly SshCodingAgentQuestionOption[];
};

export type SshCodingAgentPendingInteraction =
  | {
      id: string;
      kind: 'approval';
      title: string;
      toolName?: string;
      description?: string;
      input?: unknown;
      diff?: SshCodingAgentFileDiff;
      createdAt?: string;
    }
  | {
      id: string;
      kind: 'question';
      title: string;
      questions: readonly SshCodingAgentQuestionItem[];
      createdAt?: string;
    };

export type SshCodingAgentInteractionResponse =
  | { kind: 'approve' }
  | { kind: 'deny'; reason?: string }
  | { kind: 'answer'; answers: Readonly<Record<string, string>> };

export type SshCodingAgentUsageSummary = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costUsd?: number;
};

export type SshCodingAgentMessagePart =
  | { id: string; type: 'text'; text: string; state: 'streaming' | 'done' }
  | { id: string; type: 'reasoning'; text: string; state: 'streaming' | 'done' }
  | { id: string; type: 'tool'; toolId: string };

export type SshCodingAgentMessage = {
  id: string;
  role: 'user' | 'assistant';
  status: 'streaming' | 'success' | 'error' | 'cancelled';
  createdAt: string;
  modelName?: string;
  usage?: SshCodingAgentUsageSummary;
  parts: readonly SshCodingAgentMessagePart[];
  tools: readonly SshCodingAgentToolCall[];
};

export type SshCodingAgentSessionSummary = {
  profileId: string;
  sessionId: string;
  engineId: SshCodingAgentEngineId;
  workingDirectory: string;
  supervisor: SshCodingAgentSupervisorKind;
  state: SshCodingAgentLifecycleState;
  permissionMode: SshCodingAgentPermissionMode;
  reasoningEffort?: SshCodingAgentReasoningEffort;
  externalSessionId?: string;
  lastSeq: number;
  createdAt: string;
  updatedAt: string;
  title?: string;
};

export type SshCodingAgentHostSnapshot = {
  profileId: string;
  profileRevision: string;
  profileName: string;
  hostLabel: string;
  probeState: 'idle' | 'probing' | 'ready' | 'error';
  report: SshCodingAgentHostProbeReport | null;
  sessions: readonly SshCodingAgentSessionSummary[];
  errorCode?: string;
};

export type SshCodingAgentSessionStatus =
  | 'running'
  | 'awaiting-approval'
  | 'awaiting-input'
  | 'failed';

export type SshCodingAgentConversationPhase = 'loading' | 'current' | 'error' | 'retired';

export type SshCodingAgentConversationState = {
  phase: SshCodingAgentConversationPhase;
  capabilities: Pick<
    SshCodingAgentEngineCapabilities,
    'approvals' | 'permissionModes' | 'reasoningEfforts'
  >;
  profileId: string;
  profileName: string;
  sessionId: string;
  engineId: SshCodingAgentEngineId;
  workingDirectory: string;
  supervisor: SshCodingAgentSupervisorKind;
  permissionMode: SshCodingAgentPermissionMode;
  reasoningEffort?: SshCodingAgentReasoningEffort;
  modelName?: string;
  lifecycleState: SshCodingAgentLifecycleState;
  alive: boolean;
  lastSeq: number;
  messages: readonly SshCodingAgentMessage[];
  pendingInteractions: readonly SshCodingAgentPendingInteraction[];
  queuedPrompts: readonly string[];
  slashCommands: readonly SshCodingAgentSlashCommand[];
  submitting: boolean;
  errorCode?: string;
  errorMessage?: string;
  exitCode?: number;
};

export type SshCodingAgentSendMode = 'send' | 'steer' | 'queue';

export type SshCodingAgentStartSessionInput = {
  profileId: string;
  engineId: SshCodingAgentEngineId;
  workingDirectory?: string;
  permissionMode?: SshCodingAgentPermissionMode;
  reasoningEffort?: SshCodingAgentReasoningEffort;
  customAcpCommand?: string;
  title?: string;
};

export interface SshCodingAgentConversation {
  readonly profileId: string;
  readonly sessionId: string;
  getState(): SshCodingAgentConversationState;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<boolean>;
  send(text: string, mode?: SshCodingAgentSendMode): Promise<void>;
  cancel(): Promise<void>;
  respond(interactionId: string, response: SshCodingAgentInteractionResponse): Promise<void>;
  setPermissionMode(mode: SshCodingAgentPermissionMode): Promise<void>;
  setReasoningEffort(effort: SshCodingAgentReasoningEffort): Promise<void>;
  dispose(): void;
}

export interface SshCodingAgentModule {
  listEngineCatalog(): readonly SshCodingAgentEngineSummary[];
  getHostSnapshot(profileId: string): SshCodingAgentHostSnapshot | null;
  listTrackedHosts(): readonly SshCodingAgentHostSnapshot[];
  subscribeHosts(listener: () => void): () => void;
  probeHost(
    profileId: string,
    options?: { workingDirectory?: string; customAcpCommand?: string },
    signal?: AbortSignal,
  ): Promise<SshCodingAgentHostProbeReport>;
  listSessions(
    profileId: string,
    signal?: AbortSignal,
  ): Promise<readonly SshCodingAgentSessionSummary[]>;
  startSession(
    input: SshCodingAgentStartSessionInput,
    signal?: AbortSignal,
  ): Promise<SshCodingAgentSessionSummary>;
  stopSession(profileId: string, sessionId: string, force?: boolean): Promise<void>;
  deleteSession(profileId: string, sessionId: string): Promise<void>;
  openConversation(profileId: string, sessionId: string): SshCodingAgentConversation;
  getSessionStatus(profileId: string, sessionId: string): SshCodingAgentSessionStatus | undefined;
  subscribeSessionStatus(profileId: string, sessionId: string, listener: () => void): () => void;
  readDraft(draftKey: string): string;
  writeDraft(draftKey: string, text: string): void;
  clearDraft(draftKey: string): void;
}

export const SSH_CODING_AGENT_ENGINE_IDS: readonly SshCodingAgentEngineId[] = [
  'claude-code',
  'codex',
  'gemini-cli',
  'opencode',
  'qwen-code',
  'acp',
];

export const SSH_CODING_AGENT_PERMISSION_MODES: readonly SshCodingAgentPermissionMode[] = [
  'ask',
  'auto-edit',
  'plan',
  'read-only',
];

export const SSH_CODING_AGENT_REASONING_EFFORTS: readonly SshCodingAgentReasoningEffort[] = [
  'low',
  'medium',
  'high',
  'max',
];

export function sshCodingAgentDraftKey(profileId: string, sessionId: string): string {
  return JSON.stringify(['ssh-agent', profileId, sessionId]);
}
