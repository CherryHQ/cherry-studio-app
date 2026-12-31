import type { VoiceEngineId } from '@/shared/contracts/voice';
import type {
  MiniAppAiChatChunk,
  MiniAppCapabilityMethod,
  MiniAppModelSlots,
  MiniAppPermissionLeaf,
  MiniAppPreview,
  MiniAppRecord,
  MiniAppRuntimeDocument,
  MiniAppUsageSnapshot,
} from '@/shared/miniApp';

export type MiniAppInstallOptions = {
  reviewed: MiniAppPreview | { updateAppId: string };
  grantedOptionalPermissions?: readonly MiniAppPermissionLeaf[];
  clearExistingData?: boolean;
  signal?: AbortSignal;
};

export type MiniAppConfirmationDetail = string | { voiceEngine: VoiceEngineId };

export type MiniAppHostCallbacks = {
  runtimeKey: string;
  isForegroundVisible(): boolean;
  confirm?(permission: MiniAppPermissionLeaf, detail: MiniAppConfirmationDetail): Promise<boolean>;
  pickMedia?(
    method: 'media.pickImage' | 'media.pickFile' | 'media.takePhoto',
  ): Promise<{ bytes: Uint8Array; extension: string; mediaType: string } | null>;
  onAiChunk?(callId: string, chunk: MiniAppAiChatChunk): void;
  readClipboard?(): Promise<string>;
  writeClipboard?(text: string): Promise<void>;
  showNotification?(input: { title: string; body?: string }): Promise<void>;
  exportFile?(input: { uri: string; suggestedName: string }): Promise<{ saved: boolean }>;
};

export interface MiniAppModule {
  list(): Promise<readonly MiniAppRecord[]>;
  get(appId: string): Promise<MiniAppRecord | null>;
  previewFromFile(input: {
    uri: string;
    filename?: string;
    signal?: AbortSignal;
  }): Promise<MiniAppPreview>;
  previewFromUrl(input: { url: string; signal?: AbortSignal }): Promise<MiniAppPreview>;
  previewFromHtml(input: {
    html: string;
    title?: string;
    description?: string;
    id?: string;
  }): Promise<MiniAppPreview>;
  installFromFile(
    input: { uri: string; filename?: string; fileEntryId?: string },
    options: MiniAppInstallOptions,
  ): Promise<MiniAppRecord>;
  installFromUrl(input: { url: string }, options: MiniAppInstallOptions): Promise<MiniAppRecord>;
  installFromHtml(
    input: { html: string; title?: string; description?: string; id?: string },
    options: MiniAppInstallOptions,
  ): Promise<MiniAppRecord>;
  uninstall(appId: string): Promise<void>;
  setPinned(appId: string, pinned: boolean): Promise<MiniAppRecord>;
  setPermission(
    appId: string,
    permission: MiniAppPermissionLeaf,
    enabled: boolean,
  ): Promise<MiniAppRecord>;
  updateModelSlots(appId: string, slots: MiniAppModelSlots): Promise<MiniAppRecord>;
  clearData(appId: string): Promise<void>;
  getUsage(appId: string): Promise<MiniAppUsageSnapshot>;
  exportPackage(appId: string, signal?: AbortSignal): Promise<{ uri: string; filename: string }>;
  loadRuntimeDocument(
    appId: string,
    options: { colorScheme: 'light' | 'dark'; locale: string },
  ): Promise<MiniAppRuntimeDocument>;
  markOpened(appId: string): Promise<void>;
  invokeCapability(
    appId: string,
    method: MiniAppCapabilityMethod,
    params: Record<string, unknown>,
    host: MiniAppHostCallbacks,
    signal?: AbortSignal,
  ): Promise<unknown>;
  cancelAppCalls(appId: string): void;
  subscribe(listener: () => void): () => void;
}
