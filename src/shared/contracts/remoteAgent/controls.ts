import type { RemoteAgentAvatar, RemoteModelSelection, RemoteModelSummary } from './views';

export const REMOTE_AGENT_TYPES = ['claude-code', 'pi-durable', 'local'] as const;
export type RemoteAgentType = (typeof REMOTE_AGENT_TYPES)[number];

export const REMOTE_AGENT_PERMISSION_MODES = [
  'default',
  'acceptEdits',
  'bypassPermissions',
  'plan',
  'auto',
] as const;
export type RemoteAgentPermissionMode = (typeof REMOTE_AGENT_PERMISSION_MODES)[number];

export const REMOTE_REASONING_EFFORT_OPTIONS = [
  'default',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'auto',
] as const;
export type RemoteReasoningEffortOption = (typeof REMOTE_REASONING_EFFORT_OPTIONS)[number];

export const REMOTE_MODEL_DEFAULT_KINDS = ['explicit', 'native-default', 'unconfigured'] as const;
export type RemoteModelDefaultKind = (typeof REMOTE_MODEL_DEFAULT_KINDS)[number];

export const REMOTE_SERVICE_TIERS = ['standard', 'auto', 'fast', 'flex'] as const;
export type RemoteServiceTier = (typeof REMOTE_SERVICE_TIERS)[number];

export const REMOTE_LOCAL_AGENT_PROTOCOLS = ['acp', 'claude', 'codex', 'cursor'] as const;
export type RemoteLocalAgentProtocol = (typeof REMOTE_LOCAL_AGENT_PROTOCOLS)[number];

export const REMOTE_MODEL_SOURCES = ['cherry', 'local-native'] as const;
export type RemoteModelSource = (typeof REMOTE_MODEL_SOURCES)[number];

export const REMOTE_MODEL_CAPABILITIES = [
  'function-call',
  'reasoning',
  'image-recognition',
  'image-generation',
  'audio-recognition',
  'audio-generation',
  'embedding',
  'rerank',
  'audio-transcript',
  'video-recognition',
  'video-generation',
  'structured-output',
  'file-input',
  'code-execution',
  'file-search',
  'computer-use',
] as const;
export type RemoteModelCapability = (typeof REMOTE_MODEL_CAPABILITIES)[number];

export type RemoteControlApplication = 'session' | 'next-turn' | 'reconnect';

export type RemoteProviderIconHint = string;

export type RemoteEffortOption = {
  value: string;
  name: string;
  description?: string;
};

export type RemoteEffortCatalog = {
  controlId?: string;
  options: readonly RemoteEffortOption[];
  defaultValue?: string;
};

export type RemoteEffortSelection = {
  controlId?: string;
  value: string;
  modelId?: string;
};

export type RemoteServiceTierCatalog = {
  default: RemoteServiceTier;
  options: readonly RemoteServiceTier[];
};

export type RemoteAgentResourceRef = {
  id: string;
  name: string;
  enabled: boolean;
};

export type RemoteAgentLocalRuntimeSummary = {
  enabled: boolean;
  protocol: RemoteLocalAgentProtocol;
  presetId?: string;
  presetName?: string;
  supportsGatewayModels: boolean;
  supportsSessionRestoreCheck?: boolean;
};

export type RemotePermissionOption = {
  mode?: RemoteAgentPermissionMode;
  value: string;
  name: string;
  description?: string;
  requiresConfirmation?: boolean;
  requiresReconnect?: boolean;
};

export type RemoteAgentPermissionControl = {
  status: 'available' | 'connecting' | 'unavailable';
  currentMode?: RemoteAgentPermissionMode;
  currentValue?: string;
  application?: RemoteControlApplication;
  options: readonly RemotePermissionOption[];
};

export type RemoteSessionEffortControl = {
  controlId: string;
  currentValue: string;
  application: 'session' | 'next-turn';
  modelId?: string;
  options: readonly RemoteEffortOption[];
};

export type RemoteSessionConfigChoice = {
  value: string;
  name: string;
  description?: string;
  group?: string;
  groupName?: string;
  permissionMode?: RemoteAgentPermissionMode;
  requiresConfirmation?: boolean;
};

export type RemoteSessionConfigOption = {
  configId: string;
  name: string;
  description?: string;
  category?: string;
  role?: 'mode' | 'reasoning' | 'security';
  application?: RemoteControlApplication;
  liveOnly?: boolean;
} & (
  | {
      type: 'boolean';
      currentValue: boolean;
      confirmationValue?: boolean;
    }
  | {
      type: 'select';
      currentValue: string;
      options: readonly RemoteSessionConfigChoice[];
    }
);

export type RemoteSessionModelSelectionState =
  | 'selectable'
  | 'current-only'
  | 'empty'
  | 'unsupported'
  | 'sign-in-required';

export type RemoteSessionLocalState = 'connected' | 'connecting' | 'idle' | 'unavailable';

export type RemoteSessionControls = {
  model?: RemoteModelSummary | null;
  modelOverride?: boolean;
  modelSelection?: RemoteSessionModelSelectionState;
  permissionMode?: RemoteAgentPermissionMode;
  reasoningEffort?: RemoteReasoningEffortOption;
  serviceTier?: RemoteServiceTier;
  localState?: RemoteSessionLocalState;
  effort?: RemoteSessionEffortControl;
  configOptions?: readonly RemoteSessionConfigOption[];
  configOptionsTruncated?: boolean;
};

export type RemoteAgentDetail = {
  id: string;
  agentType: RemoteAgentType;
  name: string;
  description?: string;
  emoji?: string;
  avatar?: RemoteAgentAvatar;
  presetId?: string;
  instructions?: string;
  instructionsTruncated?: boolean;
  model: RemoteModelSummary | null;
  modelDefaultKind: RemoteModelDefaultKind;
  permission: RemoteAgentPermissionControl;
  reasoningEffort?: RemoteReasoningEffortOption;
  serviceTier?: RemoteServiceTier;
  mcps?: readonly RemoteAgentResourceRef[];
  skills?: readonly RemoteAgentResourceRef[];
  knowledgeBases?: readonly RemoteAgentResourceRef[];
  localRuntime?: RemoteAgentLocalRuntimeSummary;
  updatedAt?: string;
};

export type RemoteAgentControlsPatch = {
  agentId: string;
  sessionId?: string;
  model?: RemoteModelSelection | null;
  permissionMode?: RemoteAgentPermissionMode;
  confirmedFullAccess?: boolean;
  reasoningEffort?: RemoteReasoningEffortOption;
  reasoningValidationModel?: RemoteModelSelection;
  serviceTier?: RemoteServiceTier;
};
