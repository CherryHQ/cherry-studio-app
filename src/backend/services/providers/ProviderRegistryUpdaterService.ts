import { loggerService } from '@logger';
import { Platform } from 'react-native';

import { application } from '@/backend/core/application/Application';
import {
  AppStatePolicy,
  BaseService,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import {
  type CatalogManifest,
  CatalogManifestSchema,
  isCatalogManifestCompatible,
  type MobileRemoteRegistrySnapshot,
  PARSED_REGISTRY_CACHE_VERSION,
  REGISTRY_DESKTOP_COMPATIBILITY_VERSION,
  REGISTRY_SCHEMA_VERSION,
  REMOTE_REGISTRY_FILES,
  type RemoteRegistryFileName,
} from '@/backend/data/services/MobileRegistryLoader';
import { providerRegistryService } from '@/backend/data/services/ProviderRegistryService';
import { createHttpClient, isHttpError } from '@/backend/services/http';
import { repositorySourceOrder } from '@/backend/services/region';
import { raceAbort } from '@/backend/utils/raceAbort';
import type { ProviderRegistryUpdateResult } from '@/shared/contracts';

import {
  type ActiveProviderRegistrySlot,
  type ProviderRegistrySnapshot,
  readActiveProviderRegistrySlot,
  readParsedProviderRegistryCache,
  readProviderRegistrySnapshots,
  readProviderRegistrySnapshotSlot,
  type SnapshotSlot,
  writeParsedProviderRegistryCache,
  writeProviderRegistrySnapshot,
} from './providerRegistrySnapshot';
import { providerRegistryUpdates } from './providerRegistryUpdates';

const logger = loggerService.withContext('ProviderRegistryUpdaterService');

const REMOTE_BRANCH = 'x-files/provider-registry';
const REMOTE_SUBPATH = `v${REGISTRY_SCHEMA_VERSION}`;
const REGISTRY_SOURCES = {
  gitcode: 'https://api.gitcode.com/api/v5/repos/CherryHQ/cherry-studio/raw',
  github: `https://raw.githubusercontent.com/CherryHQ/cherry-studio/refs/heads/${REMOTE_BRANCH}/${REMOTE_SUBPATH}`,
} as const;

const REQUEST_TIMEOUT_MS = 15_000;
const FAILURE_COOLDOWN_MS = 15 * 60 * 1000;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_REGISTRY_FILE_BYTES = 5 * 1024 * 1024;

type RegistryNetworkSource = Exclude<keyof typeof REGISTRY_SOURCES, 'cache'>;

const registryHttpClients = new Map<RegistryNetworkSource, ReturnType<typeof createHttpClient>>();

function getRegistryHttpClient(source: RegistryNetworkSource) {
  let client = registryHttpClients.get(source);
  if (!client) {
    client = createHttpClient({
      serviceName: 'ProviderRegistryUpdaterService',
      operation: 'registry.update',
      baseUrl: REGISTRY_SOURCES[source],
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    registryHttpClients.set(source, client);
  }
  return client;
}

type StagedSnapshot = {
  files: Record<RemoteRegistryFileName, string>;
  manifest: CatalogManifest;
  parsed: ReturnType<typeof providerRegistryService.parseRemoteSnapshot>;
};

/**
 * Checks and applies model metadata from the desktop-published registry lane.
 *
 * The payload is unsigned, so `providers.json` deliberately remains bundled:
 * remote data can improve model descriptions and capabilities, but can never
 * redirect credentials or change a provider's API destination. Startup restores
 * a complete compatible persistent snapshot and downloads one when none is saved. Later
 * refreshes happen when the user opens a provider's model list.
 */
@Injectable('ProviderRegistryUpdaterService')
@ServicePhase(Phase.PostReady)
@AppStatePolicy('not-applicable')
export class ProviderRegistryUpdaterService extends BaseService {
  private readonly failedSources = new Map<
    RegistryNetworkSource,
    { error: Error; retryAt: number }
  >();
  private activeManifest: CatalogManifest | undefined;
  private activeSlot: ProviderRegistrySnapshot['slot'] | undefined;
  private applyInFlight: Promise<ProviderRegistryUpdateResult> | undefined;
  private readonly requestControllers = new Set<AbortController>();
  private readonly controller = new AbortController();
  private stopped = false;
  private cacheInFlight: Promise<void> | undefined;
  private cancelParsedCacheBackfill: (() => void) | undefined;
  private parsedCacheBackfillInFlight: Promise<void> | undefined;

  protected override async onReady(signal?: AbortSignal): Promise<void> {
    this.stopped = false;
    const cancel = () => this.stopRequests();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await this.restoreSnapshot();
      if (
        this.stopped ||
        (providerRegistryService.isReady() &&
          this.activeManifest?.schemaVersion === REGISTRY_SCHEMA_VERSION)
      ) {
        return;
      }
      void this.applyUpdate().catch((error: unknown) => {
        if (!this.stopped) {
          logger.warn(
            'Could not download the model registry; model use will retry',
            toError(error),
          );
        }
      });
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }

  /** Shared by model-selection surfaces so first download is deduplicated and retryable. */
  public async ensureReady(options?: { force?: boolean }): Promise<void> {
    await this.restoreSnapshot();
    if (!providerRegistryService.isReady()) {
      await this.applyUpdate(options);
    }
    if (!providerRegistryService.isReady()) {
      throw new Error('No compatible model registry is available');
    }
  }

  private restoreSnapshot(): Promise<void> {
    this.cacheInFlight ??= this.activateCachedSnapshot().catch((error: unknown) => {
      logger.warn('Could not restore the model registry; a download is required', toError(error));
    });
    return this.cacheInFlight;
  }

  /** Download and activate a newer compatible registry snapshot when the remote lane has one. */
  public applyUpdate(options?: { force?: boolean }): Promise<ProviderRegistryUpdateResult> {
    if (options?.force) {
      this.failedSources.clear();
    }
    if (this.applyInFlight) {
      return this.applyInFlight;
    }

    this.applyInFlight = this.runApplyUpdate().finally(() => {
      this.applyInFlight = undefined;
    });
    return this.applyInFlight;
  }

  protected override async onStop(): Promise<void> {
    this.stopRequests();
    await Promise.allSettled([
      this.cacheInFlight,
      this.applyInFlight,
      this.parsedCacheBackfillInFlight,
    ]);
    this.cacheInFlight = undefined;
    this.activeManifest = undefined;
    this.activeSlot = undefined;
  }

  private stopRequests(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.cancelParsedCacheBackfill?.();
    this.cancelParsedCacheBackfill = undefined;
    this.controller.abort();
    for (const controller of this.requestControllers) {
      controller.abort();
    }
    // These process-wide projections must retire while this generation is
    // still installed, never when a timed-out restore eventually finishes.
    providerRegistryService.clearRemoteSnapshot();
    providerRegistryUpdates.clear();
  }

  private activateParsedSnapshot(
    parsed: MobileRemoteRegistrySnapshot,
    manifest: CatalogManifest,
    slot: SnapshotSlot,
  ): void {
    this.activeSlot = slot;
    providerRegistryService.installRemoteSnapshot(parsed);
    this.activeManifest = manifest;
    providerRegistryUpdates.emit({ revision: manifest.revision, source: 'cache' });
  }

  private async tryActivateRawSlot(
    snapshot: ProviderRegistrySnapshot,
    options: { backfillParsedCache: boolean },
  ): Promise<boolean> {
    try {
      this.assertManifestFiles(snapshot.manifest);
      if (!isCatalogManifestCompatible(snapshot.manifest)) return false;
      const parsed = this.parseAndValidateFiles(snapshot.files, snapshot.manifest);
      if (this.stopped) return false;
      this.activateParsedSnapshot(parsed, snapshot.manifest, snapshot.slot);
      if (options.backfillParsedCache && !this.stopped) {
        this.scheduleParsedCacheBackfill(snapshot, parsed);
      }
      return true;
    } catch (error) {
      logger.warn(
        'Saved registry snapshot is unusable; trying the previous snapshot',
        toError(error),
      );
      return false;
    }
  }

  private scheduleParsedCacheBackfill(
    { slot, manifest }: ProviderRegistrySnapshot,
    parsed: MobileRemoteRegistrySnapshot,
  ): void {
    const backfill = () => {
      this.cancelParsedCacheBackfill = undefined;
      if (this.stopped) return;
      this.parsedCacheBackfillInFlight = writeParsedProviderRegistryCache(slot, manifest, parsed)
        .catch((error: unknown) => {
          logger.warn('Could not backfill parsed registry cache', toError(error), { slot });
        })
        .finally(() => {
          this.parsedCacheBackfillInFlight = undefined;
        });
    };
    if (typeof requestIdleCallback === 'function' && typeof cancelIdleCallback === 'function') {
      const handle = requestIdleCallback(backfill);
      this.cancelParsedCacheBackfill = () => cancelIdleCallback(handle);
    } else {
      const handle = setTimeout(backfill, 0);
      this.cancelParsedCacheBackfill = () => clearTimeout(handle);
    }
  }

  private async tryActivateParsedCache(
    slot: SnapshotSlot,
    expectedPointer?: ActiveProviderRegistrySlot,
  ): Promise<boolean> {
    const cached = await readParsedProviderRegistryCache(slot);
    if (!cached || this.stopped) return false;
    try {
      this.assertManifestFiles(cached.manifest);
      if (
        cached.cacheVersion !== PARSED_REGISTRY_CACHE_VERSION ||
        cached.desktopCompatibilityVersion !== REGISTRY_DESKTOP_COMPATIBILITY_VERSION ||
        !isCatalogManifestCompatible(cached.manifest) ||
        (expectedPointer &&
          (cached.manifest.revision !== expectedPointer.revision ||
            cached.manifest.schemaVersion !== expectedPointer.schemaVersion))
      ) {
        return false;
      }
      const hydrated = providerRegistryService.hydrateCachedSnapshot(cached.snapshot, {
        modelsVersion: cached.manifest.files['models.json'],
        providerModelsVersion: cached.manifest.files['provider-models.json'],
      });
      if (!hydrated || this.stopped) return false;
      this.activateParsedSnapshot(hydrated, cached.manifest, slot);
      return true;
    } catch (error) {
      logger.warn(
        'Saved parsed registry cache is unusable; falling back to snapshot',
        toError(error),
      );
      return false;
    }
  }

  private async activateCachedSnapshot(): Promise<void> {
    if (Platform.OS === 'web') return;
    const activePointer = await readActiveProviderRegistrySlot();
    if (activePointer) {
      const orderedSlots: readonly SnapshotSlot[] = [
        activePointer.slot,
        activePointer.slot === 'a' ? 'b' : 'a',
      ];
      for (const slot of orderedSlots) {
        if (this.stopped) return;
        if (
          await this.tryActivateParsedCache(
            slot,
            slot === activePointer.slot ? activePointer : undefined,
          )
        ) {
          return;
        }
        if (this.stopped) return;
        const raw = await readProviderRegistrySnapshotSlot(slot);
        if (this.stopped) return;
        if (raw && (await this.tryActivateRawSlot(raw, { backfillParsedCache: true }))) return;
      }
      return;
    }

    const snapshots = await readProviderRegistrySnapshots();
    snapshots.sort(
      (left, right) =>
        right.manifest.schemaVersion - left.manifest.schemaVersion ||
        right.manifest.revision - left.manifest.revision,
    );
    for (const snapshot of snapshots) {
      if (this.stopped) return;
      if (await this.tryActivateRawSlot(snapshot, { backfillParsedCache: true })) return;
    }
  }

  private async runApplyUpdate(): Promise<ProviderRegistryUpdateResult> {
    await this.restoreSnapshot();
    let reachedSource = false;
    let foundUpdate = false;
    let lastError: Error | undefined;

    for (const source of await this.getSourceOrder()) {
      if (this.stopped) return this.getCurrentUpdateStatus();
      const failure = this.failedSources.get(source);
      if (failure && Date.now() < failure.retryAt) {
        lastError = failure.error;
        continue;
      }

      try {
        const manifest = await this.fetchManifest(source);
        this.failedSources.delete(source);
        reachedSource = true;
        if (!manifest || !this.isUpdateAvailable(manifest)) continue;

        foundUpdate = true;
        const staged = await this.fetchAndValidate(source, manifest);
        await this.applySnapshot(staged, source);
        return { status: 'updated' };
      } catch (error) {
        lastError = toError(error);
        if (!this.stopped) {
          this.failedSources.set(source, {
            error: lastError,
            retryAt: Date.now() + FAILURE_COOLDOWN_MS,
          });
          logger.warn('Registry update failed; trying the fallback source', lastError, { source });
        }
      }
    }

    if ((!reachedSource || !providerRegistryService.isReady() || foundUpdate) && !this.stopped) {
      throw lastError ?? new Error('No provider registry source is available');
    }
    return this.getCurrentUpdateStatus();
  }

  private async applySnapshot(
    staged: StagedSnapshot,
    source: RegistryNetworkSource,
  ): Promise<void> {
    if (Platform.OS !== 'web') {
      // Backfill also writes the active slot pointer. Retire it before publishing a newer slot.
      this.cancelParsedCacheBackfill?.();
      this.cancelParsedCacheBackfill = undefined;
      if (this.parsedCacheBackfillInFlight) await this.parsedCacheBackfillInFlight;
      if (this.stopped) return;
      this.activeSlot = await writeProviderRegistrySnapshot(
        staged.files,
        staged.manifest,
        this.activeSlot,
        staged.parsed,
      );
    }
    if (this.stopped) {
      return;
    }

    providerRegistryService.installRemoteSnapshot(staged.parsed);
    this.activeManifest = staged.manifest;
    providerRegistryUpdates.emit({ revision: staged.manifest.revision, source });
    logger.info('Registry snapshot applied', {
      revision: staged.manifest.revision,
      source,
    });
  }

  private async fetchAndValidate(
    source: RegistryNetworkSource,
    manifest: CatalogManifest,
  ): Promise<StagedSnapshot> {
    const [models, providerModels] = await Promise.all([
      this.fetchText(source, 'models.json', MAX_REGISTRY_FILE_BYTES),
      this.fetchText(source, 'provider-models.json', MAX_REGISTRY_FILE_BYTES),
    ]);
    const files = {
      'models.json': models,
      'provider-models.json': providerModels,
    } satisfies Record<RemoteRegistryFileName, string>;

    return {
      files,
      manifest,
      parsed: this.parseAndValidateFiles(files, manifest),
    };
  }

  private async fetchManifest(source: RegistryNetworkSource): Promise<CatalogManifest | null> {
    const manifestBody = await this.fetchText(source, 'manifest.json', MAX_MANIFEST_BYTES);
    const manifest = CatalogManifestSchema.parse(JSON.parse(manifestBody));
    if (manifest.schemaVersion !== REGISTRY_SCHEMA_VERSION) {
      throw new Error(
        `Unsupported registry schema ${manifest.schemaVersion}; expected ${REGISTRY_SCHEMA_VERSION}`,
      );
    }
    this.assertManifestFiles(manifest);
    if (!isCatalogManifestCompatible(manifest)) {
      logger.info('Registry snapshot requires unsupported runtime semantics; skipping', {
        implementedDesktopVersion: REGISTRY_DESKTOP_COMPATIBILITY_VERSION,
        minAppVersion: manifest.minAppVersion,
        sourceAppVersion: manifest.sourceAppVersion,
      });
      return null;
    }
    return manifest;
  }

  private isUpdateAvailable(manifest: CatalogManifest): boolean {
    if (this.activeManifest && this.activeManifest.schemaVersion !== manifest.schemaVersion) {
      return true;
    }
    if (this.activeManifest && manifest.revision <= this.activeManifest.revision) {
      return false;
    }

    return REMOTE_REGISTRY_FILES.some(
      (file) => providerRegistryService.getCatalogVersion(file) !== manifest.files[file],
    );
  }

  private getCurrentUpdateStatus(): { status: 'current' } {
    return { status: 'current' };
  }

  private assertManifestFiles(manifest: CatalogManifest): void {
    for (const file of REMOTE_REGISTRY_FILES) {
      if (!manifest.files[file]) {
        throw new Error(`Registry manifest is missing ${file}`);
      }
    }
  }

  private parseAndValidateFiles(
    files: Record<RemoteRegistryFileName, string>,
    manifest: CatalogManifest,
  ): ReturnType<typeof providerRegistryService.parseRemoteSnapshot> {
    const parsed = providerRegistryService.parseRemoteSnapshot({
      models: JSON.parse(files['models.json']),
      providerModels: JSON.parse(files['provider-models.json']),
    });

    if (parsed.models.version !== manifest.files['models.json']) {
      throw new Error('models.json version does not match the registry manifest');
    }
    if (parsed.providerModels.version !== manifest.files['provider-models.json']) {
      throw new Error('provider-models.json version does not match the registry manifest');
    }

    return parsed;
  }

  private async fetchText(
    source: RegistryNetworkSource,
    name: string,
    maxBytes: number,
  ): Promise<string> {
    const controller = new AbortController();
    this.requestControllers.add(controller);

    try {
      const response = await getRegistryHttpClient(source).request<string>({
        errorDecoder: ({ status }) => ({
          message: `${name} returned HTTP ${status}`,
        }),
        maxResponseBytes: maxBytes,
        operation: name === 'manifest.json' ? 'registry.manifest' : 'registry.payload',
        method: 'GET',
        path:
          source === 'gitcode' ? `/${encodeURIComponent(`${REMOTE_SUBPATH}/${name}`)}` : `/${name}`,
        query: source === 'gitcode' ? { ref: REMOTE_BRANCH } : undefined,
        responseType: 'text',
        signal: controller.signal,
      });
      return response.data;
    } catch (error) {
      if (isHttpError(error) && error.code === 'RESPONSE_TOO_LARGE') {
        throw new Error(`${name} exceeds the ${maxBytes}-byte limit`, { cause: error });
      }
      throw error;
    } finally {
      this.requestControllers.delete(controller);
    }
  }

  private async getSourceOrder(): Promise<readonly RegistryNetworkSource[]> {
    const region = await raceAbort(
      application.get('RegionService').getRegion(),
      this.controller.signal,
    );
    return repositorySourceOrder(region);
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
