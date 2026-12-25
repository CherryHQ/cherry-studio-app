export const MINI_APP_ERROR_NAMES = [
  'PermissionDenied',
  'QuotaExceeded',
  'RateLimited',
  'Unavailable',
  'InvalidArgument',
  'Cancelled',
  'Internal',
] as const;

export type MiniAppErrorName = (typeof MINI_APP_ERROR_NAMES)[number];

export type MiniAppBridgeError = {
  name: MiniAppErrorName;
  message: string;
};

export const MINI_APP_PERMISSION_LEAVES = [
  'ai.chat',
  'db.read',
  'db.write',
  'media.pickImage',
  'media.takePhoto',
  'media.pickFile',
  'voice.speak',
  'voice.dictate',
  'voice.transcribe',
  'host.webSearch',
  'host.webFetch',
  'host.translate',
  'host.generateImage',
  'host.mcp',

  'storage.get',
  'storage.set',
  'storage.delete',
  'storage.keys',
  'file.save',
  'file.load',
  'file.list',
  'file.delete',
  'file.export',
  'notification.show',
  'network.fetch',
  'clipboard.read',
  'clipboard.write',
] as const;

export type MiniAppPermissionLeaf = (typeof MINI_APP_PERMISSION_LEAVES)[number];

export const MINI_APP_PERMISSION_WILDCARDS = [
  'ai.*',
  'db.*',
  'voice.*',
  'media.*',
  'storage.*',
  'file.*',
  'notification.*',
  'network.*',
  'clipboard.*',
] as const;

export type MiniAppPermissionWildcard = (typeof MINI_APP_PERMISSION_WILDCARDS)[number];
export type MiniAppPermissionToken = MiniAppPermissionLeaf | MiniAppPermissionWildcard;

export type MiniAppLocalizedText = string | Readonly<Record<string, string>>;

export type MiniAppManifestIcon = {
  path: string;
  sha256: string;
};

export type MiniAppManifestUpdate = {
  url: string;
  urlCn?: string;
};

export type MiniAppManifest = {
  id: string;
  name: MiniAppLocalizedText;
  description: MiniAppLocalizedText;
  version: string;
  entry: string;
  icon?: MiniAppManifestIcon;
  releaseNotes?: MiniAppLocalizedText;
  permissions?: readonly MiniAppPermissionToken[];
  optionalPermissions?: readonly MiniAppPermissionToken[];
  network?: readonly string[];
  update?: MiniAppManifestUpdate;
};

export type MiniAppDistributionPackage = {
  url: string;
  urlCn?: string;
  iconUrl?: string;
  sha256: string;
  size: number;
};

export type MiniAppDistributionManifest = MiniAppManifest & {
  package: MiniAppDistributionPackage;
};

export type MiniAppModelSlot = 'default' | 'quick';

export type MiniAppModelSlots = {
  defaultModelId?: string | null;
  quickModelId?: string | null;
};

export type MiniAppSource =
  | { kind: 'file'; filename?: string }
  | { kind: 'url'; manifestUrl: string }
  | { kind: 'html'; title?: string }
  | { kind: 'agent'; fileEntryId?: string };

export type MiniAppRecord = {
  /** Changes when either the program or its private data is replaced. */
  runtimeKey: string;
  id: string;
  manifest: MiniAppManifest;
  requiredPermissions: readonly MiniAppPermissionLeaf[];
  optionalPermissions: readonly MiniAppPermissionLeaf[];
  grantedPermissions: readonly MiniAppPermissionLeaf[];
  networkHosts: readonly string[];
  modelSlots: MiniAppModelSlots;
  pinned: boolean;
  iconDataUrl?: string | null;
  source: MiniAppSource;
  packageSizeBytes: number;
  installedAt: number;
  updatedAt: number;
  packageUpdatedAt?: number;
  lastOpenedAt: number | null;
};

export type MiniAppInstallDisposition = 'install' | 'upgrade' | 'reinstall' | 'downgrade';

export type MiniAppPreview = {
  /** The reviewed archive digest for a distribution, or tree digest for local content. */
  digest: string;
  manifest: MiniAppManifest;
  requiredPermissions: readonly MiniAppPermissionLeaf[];
  optionalPermissions: readonly MiniAppPermissionLeaf[];
  networkHosts: readonly string[];
  iconDataUrl?: string | null;
  packageSizeBytes: number;
  fileCount: number;
  source: MiniAppSource;
  existing?: {
    version: string;
    disposition: MiniAppInstallDisposition;
    grantedPermissions: readonly MiniAppPermissionLeaf[];
  };
};

export type MiniAppUsageSnapshot = {
  recordBytes: number;
  recordCount: number;
  storageBytes: number;
  storageCount: number;
  storageBytesLimit: number;
  storageCountLimit: number;
  fileBytes: number;
  fileCount: number;
  fileBytesLimit: number;
  fileCountLimit: number;
};

export type MiniAppAiChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: readonly string[];
};

export type MiniAppAiChatRequest = {
  messages: readonly MiniAppAiChatMessage[];
  reasoning?: 'on' | 'off' | boolean;
  model?: MiniAppModelSlot;
};

export type MiniAppAiChatChunk = {
  delta?: string;
  reasoningDelta?: string;
};

export type MiniAppAiCapabilities =
  | { available: false }
  | {
      available: true;
      inputModalities: ('text' | 'image')[];
      reasoning: boolean;
      contextWindow: number | null;
    };

export type MiniAppNetworkFetchRequest = {
  url: string;
  method?: string;
  headers?: Readonly<Record<string, string>>;
  body?: string;
};

export type MiniAppNetworkFetchResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

export type MiniAppHostCapabilityCategory = 'web' | 'ai';

export type MiniAppHostCapabilitySummary = {
  id: string;
  category: MiniAppHostCapabilityCategory;
  description: string;
  inputSchema?: Record<string, unknown>;
};

export type MiniAppHostMcpToolSummary = {
  serverId: string;
  serverName: string;
  pluginId?: string;
  toolName: string;
  displayName: string;
  description: string;
  inputSchema: unknown;
};

export type MiniAppCapabilityMethod =
  | 'app.getInfo'
  | 'app.getPermissions'
  | 'db.insert'
  | 'db.update'
  | 'db.delete'
  | 'db.batch'
  | 'db.query'
  | 'db.count'
  | 'db.aggregate'
  | 'media.pickImage'
  | 'media.takePhoto'
  | 'media.pickFile'
  | 'voice.getCapabilities'
  | 'voice.speak'
  | 'voice.stopSpeaking'
  | 'voice.listVoices'
  | 'voice.dictate'
  | 'voice.stopDictation'
  | 'voice.transcribe'
  | 'ai.chat'
  | 'ai.cancel'
  | 'ai.getCapabilities'
  | 'storage.get'
  | 'storage.set'
  | 'storage.delete'
  | 'storage.keys'
  | 'storage.usage'
  | 'file.save'
  | 'file.load'
  | 'file.list'
  | 'file.delete'
  | 'file.usage'
  | 'file.export'
  | 'network.fetch'
  | 'clipboard.read'
  | 'clipboard.write'
  | 'notification.show'
  | 'host.getCapabilities'
  | 'host.invoke'
  | 'host.listMcpTools'
  | 'host.callMcpTool';

export type MiniAppBridgeIncomingMessage =
  | {
      type: 'cherry:req';
      generation: number;
      id: string;
      method: MiniAppCapabilityMethod;
      params?: Record<string, unknown>;
    }
  | {
      type: 'cherry:asset';
      generation: number;
      id: string;
      path: string;
    }
  | {
      type: 'cherry:runtime-error';
      generation: number;
      message: string;
      stack?: string;
    };

export type MiniAppBridgeOutgoingMessage =
  | {
      type: 'cherry:res';
      generation: number;
      id: string;
      ok: true;
      result: unknown;
    }
  | {
      type: 'cherry:res';
      generation: number;
      id: string;
      ok: false;
      error: MiniAppBridgeError;
    }
  | {
      type: 'cherry:chunk';
      generation: number;
      callId: string;
      chunk: MiniAppAiChatChunk;
    }
  | {
      type: 'cherry:event';
      generation: number;
      event:
        | 'app.visibilityChange'
        | 'app.localeChange'
        | 'app.themeChange'
        | 'app.topInsetChange'
        | 'app.dockInsetChange';
      payload: unknown;
    };

export type MiniAppRuntimeDocument = {
  runtimeKey: string;
  readAsset(relativePath: string): Promise<MiniAppPackageAsset>;
  appId: string;
  version: string;
  html: string;
  title: string;
};

export type MiniAppPackageAsset = {
  path: string;
  mediaType: string;
  base64: string;
  size: number;
};

export const MINI_APP_LIMITS = {
  maxArchiveBytes: 50 * 1024 * 1024,
  maxExtractedBytes: 100 * 1024 * 1024,
  maxArchiveEntries: 2000,
  maxManifestBytes: 256 * 1024,
  maxIconBytes: 5 * 1024 * 1024,
  maxInlineImageBytes: 512 * 1024,
  maxPermissionsCount: 32,
  maxNetworkHosts: 20,
  maxIdLength: 120,
  maxNameLength: 64,
  maxDescriptionLength: 200,
  maxReleaseNotesLength: 500,
  maxLocaleEntries: 20,
  maxVersionLength: 32,
  recordCountLimit: 50000,
  recordBytesLimit: 50 * 1024 * 1024,
  storageBytesLimit: 5 * 1024 * 1024,
  storageCountLimit: 500,
  storageKeyMaxLength: 256,
  storageValueMaxBytes: 1024 * 1024,
  fileBytesLimit: 50 * 1024 * 1024,
  fileCountLimit: 200,
  fileMaxSingleBytes: 10 * 1024 * 1024,
  networkRequestMaxBytes: 1024 * 1024,
  networkResponseMaxBytes: 5 * 1024 * 1024,
  networkTimeoutMs: 30_000,
  networkRateLimitPerMin: 30,
  aiConcurrencyLimit: 2,
  aiRateLimitPerMin: 20,
  aiMaxMessages: 100,
  aiMaxTotalChars: 200_000,
} as const;
