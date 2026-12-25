import { Directory, File, Paths } from 'expo-file-system';

import { Emitter } from '@/backend/core/lifecycle/event';
import type { DbService } from '@/backend/data/db/DbService';
import { MiniAppService } from '@/backend/data/services/miniApp';
import { CACHE_STORAGE_RESOURCES } from '@/backend/data/storage/manifest';
import { createHttpClient, isPublicWebUrl } from '@/backend/services/http';
import type {
  MiniAppHostCallbacks,
  MiniAppInstallOptions,
  MiniAppModule,
} from '@/shared/contracts/miniApps';
import {
  assembleMiniAppHtml,
  encodeBytesToBase64,
  evaluateMiniAppUpdateEligibility,
  parseMiniAppManifest,
  mediaTypeForMiniAppAsset,
  MINI_APP_LIMITS,
  MiniAppError,
  parseMiniAppDistributionManifest,
  resolveInstallDisposition,
  resolveLocalizedText,
  resolveRelativePackagePath,
  wrapSingleHtmlAsMiniApp,
  type MiniAppCapabilityMethod,
  type MiniAppDistributionManifest,
  type MiniAppModelSlots,
  type MiniAppPackageAsset,
  type MiniAppPreview,
  type MiniAppRecord,
  type MiniAppRuntimeDocument,
  type MiniAppSource,
} from '@/shared/miniApp';
import { deepEqual } from '@/shared/utils/deepEqual';
import { sha256Hex } from '@/shared/utils/sha256';

import { MiniAppAiRunner, type MiniAppAiRunnerDependencies } from './miniAppAiRunner';
import {
  inlineMiniAppIconDataUrl,
  inspectMiniAppBytes,
  miniAppContentHash,
  inspectMiniAppFileUri,
  validateMiniAppFiles,
  verifyMiniAppIconBytes,
  writeMiniAppZipFile,
  type InspectedMiniAppArchive,
} from './miniAppArchive';
import { MiniAppCapabilityDispatcher } from './miniAppCapabilities';
import type { MiniAppHostCapabilityRunner } from './miniAppHostCapabilities';
import { MiniAppStore } from './MiniAppStore';
import type { MiniAppVoicePort } from './miniAppVoice';

export type MiniAppModuleDependencies = {
  ai: MiniAppAiRunnerDependencies;
  voice?: () => MiniAppVoicePort;
  hostCapabilities?: MiniAppHostCapabilityRunner;
  hostVersion: string;
  store?: MiniAppStore;
  database?: () => DbService;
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

export function createMiniAppModule(
  deps: MiniAppModuleDependencies,
): MiniAppModule & { busy(): boolean; dispose(): Promise<void> } {
  const store = deps.store ?? new MiniAppStore(new MiniAppService(deps.database));
  const aiRunner = new MiniAppAiRunner({
    ...deps.ai,
    loadImage: (appId, name) => store.fileLoad(appId, name),
  });
  const dispatcher = new MiniAppCapabilityDispatcher({
    store,
    aiRunner,
    voice: deps.voice,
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
      digest: await miniAppContentHash(inspected.files),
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
    options: MiniAppInstallOptions,
  ): Promise<MiniAppRecord> {
    options.signal?.throwIfAborted();
    const review = options.reviewed;
    if (
      'manifest' in review &&
      !deepEqual(parseMiniAppManifest(review.manifest).manifest, inspected.manifest)
    )
      throw new MiniAppError('PermissionDenied', 'The app changed since review. Review it again.');
    const oneTap = 'updateAppId' in review;

    const timestamp = now();
    const record = await store.commitPackageInstall({
      appId: inspected.manifest.id,
      files: inspected.files,
      expectedContentHash: source.kind !== 'url' && 'digest' in review ? review.digest : undefined,
      oneTap,
      clearExistingData: oneTap ? false : options.clearExistingData,
      buildRecord: (existing) => {
        options.signal?.throwIfAborted();
        if (oneTap) {
          if (
            !existing ||
            review.updateAppId !== inspected.manifest.id ||
            !evaluateMiniAppUpdateEligibility({
              installed: existing,
              incomingVersion: inspected.manifest.version,
              incomingRequiredPermissions: inspected.requiredPermissions,
              incomingNetworkHosts: inspected.networkHosts,
            }).canOneTapUpdate
          )
            throw new MiniAppError('PermissionDenied', 'This update requires review.');
        }
        const selected = oneTap ? existing?.grantedPermissions : options.grantedOptionalPermissions;
        const grantedPermissions = [
          ...inspected.requiredPermissions,
          ...inspected.optionalPermissions.filter((leaf) => selected?.includes(leaf)),
        ];
        return {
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
          packageUpdatedAt: timestamp,
          lastOpenedAt: existing?.lastOpenedAt ?? null,
        };
      },
    });

    dispatcher.cancelAppCalls(record.id);
    changes.fire();
    return record;
  }

  async function loadDistributionPreviewIcon(
    manifest: MiniAppDistributionManifest,
    signal?: AbortSignal,
  ): Promise<string | null> {
    if (!manifest.package.iconUrl || !manifest.icon) return null;
    try {
      const iconBytes = await fetchBytes(
        manifest.package.iconUrl,
        MINI_APP_LIMITS.maxIconBytes,
        signal,
      );
      if (sha256Hex(iconBytes) !== manifest.icon.sha256) return null;
      const mediaType = verifyMiniAppIconBytes(iconBytes, manifest.icon.path);
      return inlineMiniAppIconDataUrl(iconBytes, mediaType);
    } catch {
      signal?.throwIfAborted();
      return null;
    }
  }

  async function downloadVerifiedDistributionArchive(
    url: string,
    expectedDigest: string,
    signal?: AbortSignal,
  ): Promise<InspectedMiniAppArchive> {
    const rawManifest = await fetchJson(url, signal);
    const parsed = parseMiniAppDistributionManifest(rawManifest, url);
    if (parsed.manifest.package.sha256 !== expectedDigest)
      throw new MiniAppError('PermissionDenied', 'The distribution changed since review.');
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
    if (!deepEqual(archive.manifest, parseMiniAppManifest(parsed.manifest).manifest)) {
      throw new MiniAppError(
        'InvalidArgument',
        'Archive manifest.json does not match the distribution manifest.',
      );
    }
    return archive;
  }

  return {
    busy: () => store.busy,
    dispose: () => {
      dispatcher.dispose();
      changes.dispose();
      return store.dispose();
    },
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
      const [existing, iconDataUrl] = await Promise.all([
        store.getRecord(parsed.manifest.id),
        loadDistributionPreviewIcon(parsed.manifest, signal),
      ]);
      return {
        digest: parsed.manifest.package.sha256,
        manifest: parsed.manifest,
        requiredPermissions: parsed.requiredPermissions,
        optionalPermissions: parsed.optionalPermissions,
        networkHosts: parsed.networkHosts,
        iconDataUrl,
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
      const inspected = await inspectMiniAppFileUri(uri, options.signal);
      const source: MiniAppSource = fileEntryId
        ? { kind: 'agent', fileEntryId }
        : { kind: 'file', ...(filename ? { filename } : {}) };
      return commitInstall(inspected, source, options);
    },

    async installFromUrl({ url }, options) {
      if (
        !('digest' in options.reviewed) ||
        options.reviewed.source.kind !== 'url' ||
        options.reviewed.source.manifestUrl !== url.trim()
      )
        throw new MiniAppError('PermissionDenied', 'Review the source before installing.');
      const inspected = await downloadVerifiedDistributionArchive(
        url,
        options.reviewed.digest,
        options.signal,
      );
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
      const next = await store.updateRecord(appId, (record) => ({
        ...record,
        pinned,
        updatedAt: now(),
      }));
      changes.fire();
      return next;
    },

    async setPermission(appId, permission, enabled) {
      const next = await store.updateRecord(appId, (record) => {
        const declared = [...record.requiredPermissions, ...record.optionalPermissions];
        if (!declared.includes(permission))
          throw new MiniAppError('InvalidArgument', 'Undeclared permission.');
        const granted = new Set(record.grantedPermissions);
        if (enabled) granted.add(permission);
        else granted.delete(permission);
        return {
          ...record,
          grantedPermissions: declared.filter((leaf) => granted.has(leaf)),
          updatedAt: now(),
        };
      });
      if (!enabled) dispatcher.cancelAppCalls(appId);
      changes.fire();
      return next;
    },

    async updateModelSlots(appId, slots: MiniAppModelSlots) {
      await aiRunner.validateModelSlots(slots);
      const next = await store.updateRecord(appId, (record) => ({
        ...record,
        modelSlots: {
          ...record.modelSlots,
          ...slots,
        },
        updatedAt: now(),
      }));
      dispatcher.cancelAppCalls(appId);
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
      const exportDir = new Directory(Paths.cache, CACHE_STORAGE_RESOURCES.miniAppExports.name);
      if (!exportDir.exists) exportDir.create({ intermediates: true, idempotent: true });
      const destination = new File(exportDir, filename);
      if (destination.exists) destination.delete();
      await writeMiniAppZipFile(destination, files, signal);
      return { uri: destination.uri, filename };
    },

    async loadRuntimeDocument(appId, { colorScheme, locale }): Promise<MiniAppRuntimeDocument> {
      const { record, packageKey } = await store.requireInstallation(appId);
      const files = await store.readAllPackageFiles(appId, packageKey);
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

      return {
        appId: record.id,
        runtimeKey: record.runtimeKey,
        async readAsset(relativePath): Promise<MiniAppPackageAsset> {
          const current = await store.requireInstallation(appId);
          if (current.record.runtimeKey !== record.runtimeKey)
            throw new MiniAppError('Cancelled', 'The installed app changed. Reload it.');
          const path = resolveRelativePackagePath(record.manifest.entry, relativePath);
          if (!path) throw new MiniAppError('InvalidArgument', 'Invalid package asset path.');
          const bytes = files.get(path);
          if (!bytes) throw new MiniAppError('Unavailable', 'Asset not found.');
          return {
            path,
            mediaType: mediaTypeForMiniAppAsset(path),
            base64: encodeBytesToBase64(bytes),
            size: bytes.byteLength,
          };
        },
        version: record.manifest.version,
        title: resolveLocalizedText(record.manifest.name, locale) || record.id,
        html,
      };
    },

    async markOpened(appId) {
      try {
        await store.updateRecord(appId, (record) => ({
          ...record,
          lastOpenedAt: now(),
        }));
      } catch (error) {
        if (error instanceof MiniAppError && error.code === 'Unavailable') {
          return;
        }
        throw error;
      }
      changes.fire();
    },

    async invokeCapability(
      appId: string,
      method: MiniAppCapabilityMethod,
      params: Record<string, unknown>,
      host: MiniAppHostCallbacks,
      signal?: AbortSignal,
    ) {
      const { record } = await store.requireInstallation(appId);
      if (record.runtimeKey !== host.runtimeKey)
        throw new MiniAppError('Cancelled', 'The installed app changed. Reload it.');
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
