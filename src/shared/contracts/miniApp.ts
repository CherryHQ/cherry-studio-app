import type {
  MiniAppAiChatChunk,
  MiniAppCapabilityMethod,
  MiniAppModelSlots,
  MiniAppPackageAsset,
  MiniAppPermissionLeaf,
  MiniAppPreview,
  MiniAppRecord,
  MiniAppRuntimeDocument,
  MiniAppUsageSnapshot,
} from '@/shared/miniApp';

export type MiniAppInstallOptions = {
  grantedOptionalPermissions?: readonly MiniAppPermissionLeaf[];
  clearExistingData?: boolean;
  signal?: AbortSignal;
};

export type MiniAppHostCallbacks = {
  isForegroundVisible(): boolean;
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
    options?: MiniAppInstallOptions,
  ): Promise<MiniAppRecord>;
  installFromUrl(input: { url: string }, options?: MiniAppInstallOptions): Promise<MiniAppRecord>;
  installFromHtml(
    input: { html: string; title?: string; description?: string; id?: string },
    options?: MiniAppInstallOptions,
  ): Promise<MiniAppRecord>;
  uninstall(appId: string): Promise<void>;
  setPinned(appId: string, pinned: boolean): Promise<MiniAppRecord>;
  updatePermissions(
    appId: string,
    grantedOptionalPermissions: readonly MiniAppPermissionLeaf[],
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
  readPackageAsset(appId: string, relativePath: string): Promise<MiniAppPackageAsset>;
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
