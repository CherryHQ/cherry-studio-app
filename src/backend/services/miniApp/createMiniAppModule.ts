import { Directory, File, Paths } from 'expo-file-system';

import { Emitter } from '@/backend/core/lifecycle/event';
import { createHttpClient, isPublicWebUrl } from '@/backend/services/http';
import type {
  MiniAppHostCallbacks,
  MiniAppInstallOptions,
  MiniAppModule,
} from '@/shared/contracts/miniApp';
import {
  assembleMiniAppHtml,
  encodeBytesToBase64,
  mediaTypeForMiniAppAsset,
  MINI_APP_LIMITS,
  MiniAppError,
  normalizePackagePath,
  parseMiniAppDistributionManifest,
  resolveInstallDisposition,
  resolveLocalizedText,
  wrapSingleHtmlAsMiniApp,
  type MiniAppCapabilityMethod,
  type MiniAppModelSlots,
  type MiniAppPackageAsset,
  type MiniAppPermissionLeaf,
  type MiniAppPreview,
  type MiniAppRecord,
  type MiniAppRuntimeDocument,
  type MiniAppSource,
} from '@/shared/miniApp';
import { sha256Hex } from '@/shared/utils/sha256';

import { FileMiniAppStore } from './FileMiniAppStore';
import { MiniAppAiRunner, type MiniAppAiRunnerDependencies } from './miniAppAiRunner';
import {
  inspectMiniAppBytes,
  inspectMiniAppFileUri,
  validateMiniAppFiles,
  writeMiniAppZipFile,
  type InspectedMiniAppArchive,
} from './miniAppArchive';
import { MiniAppCapabilityDispatcher } from './miniAppCapabilities';
import type { MiniAppHostCapabilityRunner } from './miniAppHostCapabilities';

export type MiniAppModuleDependencies = {
  ai: MiniAppAiRunnerDependencies;
  hostCapabilities?: MiniAppHostCapabilityRunner;
  hostVersion: string;
  store?: FileMiniAppStore;
  now?: () => number;
  fetchUrlJson?: (url: string, signal?: AbortSignal) => Promise<unknown>;
  fetchUrlBytes?: (url: string, maxBytes: number, signal?: AbortSignal) => Promise<Uint8Array>;
};

const utf8Decoder = new TextDecoder();

function parsePublicHttpsUrl(raw: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new MiniAppError('InvalidArgument', `${label} is not a valid URL.`);
  }
  if (parsed.protocol !== 'https:' || parsed.port || !isPublicWebUrl(parsed)) {
    throw new MiniAppError('InvalidArgument', `${label} must be a public HTTPS URL.`);
  }
  return parsed;
}

async function defaultFetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const parsed = parsePublicHttpsUrl(url, 'Manifest URL');
  const client = createHttpClient({
    baseUrl: parsed.origin,
    serviceName: 'MiniAppDistribution',
    timeoutMs: MINI_APP_LIMITS.networkTimeoutMs,
  });
  const response = await client.request<unknown>({
    method: 'GET',
    path: `${parsed.pathname || '/'}${parsed.search}`,
    logPath: '/miniapp-manifest',
    credentials: 'omit',
    redirect: 'error',
    responseType: 'json',
    maxResponseBytes: MINI_APP_LIMITS.maxManifestBytes,
    signal,
  });
  return response.data;
}

async function defaultFetchBytes(
  url: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const parsed = parsePublicHttpsUrl(url, 'Package URL');
  const client = createHttpClient({
    baseUrl: parsed.origin,
    serviceName: 'MiniAppDistribution',
    timeoutMs: 60_000,
  });
  const response = await client.request<ArrayBuffer>({
    method: 'GET',
    path: `${parsed.pathname || '/'}${parsed.search}`,
    logPath: '/miniapp-package',
    credentials: 'omit',
    redirect: 'error',
    responseType: 'arraybuffer',
    maxResponseBytes: maxBytes,
    signal,
  });
  return new Uint8Array(response.data);
}

export function createMiniAppModule(deps: MiniAppModuleDependencies): MiniAppModule {
  const store = deps.store ?? new FileMiniAppStore();
  const aiRunner = new MiniAppAiRunner(deps.ai);
  const dispatcher = new MiniAppCapabilityDispatcher({
    store,
    aiRunner,
    hostCapabilities: deps.hostCapabilities,
    hostVersion: deps.hostVersion,
    locale: deps.ai.locale,
    now: deps.now,
  });
  const now = deps.now ?? Date.now;
  const fetchJson = deps.fetchUrlJson ?? defaultFetchJson;
  const fetchBytes = deps.fetchUrlBytes ?? defaultFetchBytes;
  const changes = new Emitter<void>();

  async function buildPreview(
    inspected: InspectedMiniAppArchive,
    source: MiniAppSource,
  ): Promise<MiniAppPreview> {
    const existing = await store.getRecord(inspected.manifest.id);
    return {
      manifest: inspected.manifest,
      requiredPermissions: inspected.requiredPermissions,
      optionalPermissions: inspected.optionalPermissions,
      networkHosts: inspected.networkHosts,
      iconDataUrl: inspected.iconDataUrl,
      packageSizeBytes: inspected.packageSizeBytes,
      fileCount: inspected.files.size,
      source,
      ...(existing
        ? {
            existing: {
              version: existing.manifest.version,
              disposition: resolveInstallDisposition(
                existing.manifest.version,
                inspected.manifest.version,
              ),
              grantedPermissions: existing.grantedPermissions,
            },
          }
        : {}),
    };
  }

  async function commitInstall(
    inspected: InspectedMiniAppArchive,
    source: MiniAppSource,
    options?: MiniAppInstallOptions,
  ): Promise<MiniAppRecord> {
    options?.signal?.throwIfAborted();
    const existing = await store.getRecord(inspected.manifest.id);
    const allowedOptional = new Set<MiniAppPermissionLeaf>(inspected.optionalPermissions);
    const selectedOptional = (options?.grantedOptionalPermissions ?? []).filter((leaf) =>
      allowedOptional.has(leaf),
    );
    const grantedPermissions = [
      ...new Set<MiniAppPermissionLeaf>([...inspected.requiredPermissions, ...selectedOptional]),
    ];

    if (existing && options?.clearExistingData) {
      await store.clearAppData(existing.id);
    }

    await store.writePackageFiles(inspected.manifest.id, inspected.files);

    const timestamp = now();
    const record: MiniAppRecord = {
      id: inspected.manifest.id,
      manifest: inspected.manifest,
      requiredPermissions: inspected.requiredPermissions,
      optionalPermissions: inspected.optionalPermissions,
      grantedPermissions,
      networkHosts: inspected.networkHosts,
      modelSlots: existing?.modelSlots ?? {},
      pinned: existing?.pinned ?? false,
      iconDataUrl: inspected.iconDataUrl,
      source,
      packageSizeBytes: inspected.packageSizeBytes,
      installedAt: existing?.installedAt ?? timestamp,
      updatedAt: timestamp,
      lastOpenedAt: existing?.lastOpenedAt ?? null,
    };

    await store.saveRecord(record);
    changes.fire();
    return record;
  }

  async function downloadVerifiedDistributionArchive(
    url: string,
    signal?: AbortSignal,
  ): Promise<InspectedMiniAppArchive> {
    const rawManifest = await fetchJson(url, signal);
    const parsed = parseMiniAppDistributionManifest(rawManifest, url);
    const bytes = await fetchBytes(
      parsed.manifest.package.url,
      Math.min(parsed.manifest.package.size, MINI_APP_LIMITS.maxArchiveBytes),
      signal,
    );
    if (bytes.byteLength !== parsed.manifest.package.size) {
      throw new MiniAppError(
        'InvalidArgument',
        'Downloaded .miniapp size does not match the distribution manifest.',
      );
    }
    const digest = sha256Hex(bytes);
    if (digest !== parsed.manifest.package.sha256) {
      throw new MiniAppError(
        'InvalidArgument',
        'Downloaded .miniapp SHA-256 checksum does not match the distribution manifest.',
      );
    }
    const archive = await inspectMiniAppBytes(bytes, signal);
    if (
      archive.manifest.id !== parsed.manifest.id ||
      archive.manifest.version !== parsed.manifest.version
    ) {
      throw new MiniAppError(
        'InvalidArgument',
        'Archive manifest.json does not match the distribution manifest.',
      );
    }
    return archive;
  }

  return {
    async list() {
      return store.listRecords();
    },

    async get(appId) {
      return store.getRecord(appId);
    },

    async previewFromFile({ uri, filename, signal }) {
      const inspected = await inspectMiniAppFileUri(uri, signal);
      return buildPreview(inspected, { kind: 'file', ...(filename ? { filename } : {}) });
    },

    async previewFromUrl({ url, signal }) {
      const rawManifest = await fetchJson(url, signal);
      const parsed = parseMiniAppDistributionManifest(rawManifest, url);
      const existing = await store.getRecord(parsed.manifest.id);
      return {
        manifest: parsed.manifest,
        requiredPermissions: parsed.requiredPermissions,
        optionalPermissions: parsed.optionalPermissions,
        networkHosts: parsed.networkHosts,
        iconDataUrl: null,
        packageSizeBytes: parsed.manifest.package.size,
        fileCount: 0,
        source: { kind: 'url', manifestUrl: url.trim() },
        ...(existing
          ? {
              existing: {
                version: existing.manifest.version,
                disposition: resolveInstallDisposition(
                  existing.manifest.version,
                  parsed.manifest.version,
                ),
                grantedPermissions: existing.grantedPermissions,
              },
            }
          : {}),
      };
    },

    async previewFromHtml(input) {
      const wrapped = wrapSingleHtmlAsMiniApp(input);
      const inspected = validateMiniAppFiles(wrapped.files);
      return buildPreview(inspected, {
        kind: 'html',
        ...(input.title ? { title: input.title } : {}),
      });
    },

    async installFromFile({ uri, filename, fileEntryId }, options) {
      const inspected = await inspectMiniAppFileUri(uri, options?.signal);
      const source: MiniAppSource = fileEntryId
        ? { kind: 'agent', fileEntryId }
        : { kind: 'file', ...(filename ? { filename } : {}) };
      return commitInstall(inspected, source, options);
    },

    async installFromUrl({ url }, options) {
      const inspected = await downloadVerifiedDistributionArchive(url, options?.signal);
      return commitInstall(inspected, { kind: 'url', manifestUrl: url.trim() }, options);
    },

    async installFromHtml(input, options) {
      const wrapped = wrapSingleHtmlAsMiniApp(input);
      const inspected = validateMiniAppFiles(wrapped.files);
      return commitInstall(
        inspected,
        { kind: 'html', ...(input.title ? { title: input.title } : {}) },
        options,
      );
    },

    async uninstall(appId) {
      dispatcher.cancelAppCalls(appId);
      await store.removeApp(appId);
      changes.fire();
    },

    async setPinned(appId, pinned) {
      const record = await store.getRecord(appId);
      if (!record) throw new MiniAppError('Unavailable', `MiniApp "${appId}" is not installed.`);
      const next: MiniAppRecord = { ...record, pinned, updatedAt: now() };
      await store.saveRecord(next);
      changes.fire();
      return next;
    },

    async updatePermissions(appId, grantedOptionalPermissions) {
      const record = await store.getRecord(appId);
      if (!record) throw new MiniAppError('Unavailable', `MiniApp "${appId}" is not installed.`);
      const allowedOptional = new Set<MiniAppPermissionLeaf>(record.optionalPermissions);
      const filtered = grantedOptionalPermissions.filter((leaf) => allowedOptional.has(leaf));
      const next: MiniAppRecord = {
        ...record,
        grantedPermissions: [
          ...new Set<MiniAppPermissionLeaf>([...record.requiredPermissions, ...filtered]),
        ],
        updatedAt: now(),
      };
      await store.saveRecord(next);
      changes.fire();
      return next;
    },

    async updateModelSlots(appId, slots: MiniAppModelSlots) {
      const record = await store.getRecord(appId);
      if (!record) throw new MiniAppError('Unavailable', `MiniApp "${appId}" is not installed.`);
      const next: MiniAppRecord = {
        ...record,
        modelSlots: {
          ...record.modelSlots,
          ...slots,
        },
        updatedAt: now(),
      };
      await store.saveRecord(next);
      changes.fire();
      return next;
    },

    async clearData(appId) {
      dispatcher.cancelAppCalls(appId);
      await store.clearAppData(appId);
      changes.fire();
    },

    async getUsage(appId) {
      return store.getUsageSnapshot(appId);
    },

    async exportPackage(appId, signal) {
      const record = await store.getRecord(appId);
      if (!record) throw new MiniAppError('Unavailable', `MiniApp "${appId}" is not installed.`);
      const files = await store.readAllPackageFiles(appId);
      if (!files.has('manifest.json')) {
        throw new MiniAppError('Unavailable', 'MiniApp package files are missing.');
      }
      const slug = record.id.replace(/[^a-z0-9.-]/g, '-');
      const filename = `${slug}-${record.manifest.version}.miniapp`;
      const exportDir = new Directory(Paths.cache, 'MiniAppExports');
      if (!exportDir.exists) exportDir.create({ intermediates: true, idempotent: true });
      const destination = new File(exportDir, filename);
      if (destination.exists) destination.delete();
      await writeMiniAppZipFile(destination, files, signal);
      return { uri: destination.uri, filename };
    },

    async loadRuntimeDocument(appId, { colorScheme, locale }): Promise<MiniAppRuntimeDocument> {
      const record = await store.getRecord(appId);
      if (!record) throw new MiniAppError('Unavailable', `MiniApp "${appId}" is not installed.`);
      const files = await store.readAllPackageFiles(appId);
      const entryBytes = files.get(record.manifest.entry);
      if (!entryBytes) {
        throw new MiniAppError('Unavailable', 'MiniApp entry HTML could not be found.');
      }
      const html = assembleMiniAppHtml({
        entryPath: record.manifest.entry,
        entryHtml: utf8Decoder.decode(entryBytes),
        colorScheme,
        readAsset: (path) => files.get(path) ?? null,
      });

      const updated: MiniAppRecord = { ...record, lastOpenedAt: now() };
      await store.saveRecord(updated);
      changes.fire();

      return {
        appId: record.id,
        version: record.manifest.version,
        title: resolveLocalizedText(record.manifest.name, locale) || record.id,
        html,
      };
    },

    async readPackageAsset(appId, relativePath): Promise<MiniAppPackageAsset> {
      const normalized = normalizePackagePath(relativePath);
      if (!normalized) {
        throw new MiniAppError('InvalidArgument', 'Invalid package asset path.');
      }
      const bytes = await store.readPackageFile(appId, normalized);
      if (!bytes) {
        throw new MiniAppError('Unavailable', `Asset "${normalized}" not found.`);
      }
      return {
        path: normalized,
        mediaType: mediaTypeForMiniAppAsset(normalized),
        base64: encodeBytesToBase64(bytes),
        size: bytes.byteLength,
      };
    },

    async invokeCapability(
      appId: string,
      method: MiniAppCapabilityMethod,
      params: Record<string, unknown>,
      host: MiniAppHostCallbacks,
      signal?: AbortSignal,
    ) {
      const record = await store.getRecord(appId);
      if (!record) throw new MiniAppError('Unavailable', `MiniApp "${appId}" is not installed.`);
      return dispatcher.invoke(record, method, params, host, signal);
    },

    cancelAppCalls(appId) {
      dispatcher.cancelAppCalls(appId);
    },

    subscribe(listener) {
      const disposable = changes.event(listener);
      return () => disposable.dispose();
    },
  };
}
