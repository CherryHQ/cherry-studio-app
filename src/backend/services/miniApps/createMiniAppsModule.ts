import type { ResolvedFile } from '@/shared/contracts/file';
import type {
  MiniAppBridgeHandleResult,
  MiniAppChangeEvent,
  MiniAppsModule,
} from '@/shared/contracts/miniApps';
import type { FileEntryId } from '@/shared/data/types/file';
import {
  MINI_APP_MAX_HTML_BYTES,
  MiniAppProtocolError,
  createArchiveFilename,
  createMiniAppStorageController,
  decodeCherryAppArchive,
  encodeCherryAppArchive,
  extractHtmlTitle,
  normalizeMiniAppNotifyTone,
  toMiniAppBridgeErrorResponse,
  type MiniAppBridgeRequest,
  type MiniAppJsonObject,
  type MiniAppJsonValue,
  type MiniAppNotifyTone,
  type MiniAppTableListOptions,
  type MiniAppTableQuery,
} from '@/shared/miniApps';

import { FileMiniAppStore, type MiniAppFileSystem } from './FileMiniAppStore';

export type MiniAppsFilePort = {
  getLibraryFileId(id: string): Promise<string | null>;
  resolve(id: FileEntryId): Promise<ResolvedFile | null>;
  readText(uri: string, maxBytes: number): Promise<string>;
};

export type CreateMiniAppsModuleDependencies = {
  files: MiniAppsFilePort;
  store?: FileMiniAppStore;
  fs?: MiniAppFileSystem;
  rootPath: () => readonly string[];
  assertWritable?: () => void;
  createId?: () => string;
  now?: () => number;
};

function isHtmlFile(filename: string, mediaType: string): boolean {
  return mediaType.toLowerCase().includes('html') || /\.(html?|xhtml)$/i.test(filename);
}

function stripHtmlExtension(filename: string): string {
  return filename.trim().replace(/\.(html?|xhtml)$/i, '') || 'Mini App';
}

function asObject(value: unknown): MiniAppJsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as MiniAppJsonObject)
    : undefined;
}

const asString = (value: unknown) => (typeof value === 'string' ? value : '');
const asOptionalString = (value: unknown) => (typeof value === 'string' ? value : undefined);

export function createMiniAppsModule(deps: CreateMiniAppsModuleDependencies): MiniAppsModule {
  const store =
    deps.store ??
    new FileMiniAppStore({
      fs: deps.fs,
      rootPath: deps.rootPath,
      assertWritable: deps.assertWritable,
      createId: deps.createId,
      now: deps.now,
    });
  const storage = createMiniAppStorageController(store.createStorageAdapter());
  const listeners = new Set<(event: MiniAppChangeEvent) => void>();

  const emit = (event: MiniAppChangeEvent) => {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // Observers must not break committed storage mutations.
      }
    }
  };

  const requireAppExists = async (appId: string) => {
    const app = await store.getAppById(appId);
    if (!app) {
      throw new MiniAppProtocolError('not_found', `Mini App "${appId}" was not found.`);
    }
    return app;
  };

  async function dispatchBridgeMethod(
    appId: string,
    request: MiniAppBridgeRequest,
  ): Promise<{ result: unknown; notify?: { message: string; tone: MiniAppNotifyTone } }> {
    const { params } = request;
    switch (request.method) {
      case 'kv.get':
        return {
          result: await moduleApi.queryData(appId, { kind: 'kv.get', key: asString(params.key) }),
        };
      case 'kv.list':
        return {
          result: await moduleApi.queryData(appId, {
            kind: 'kv.list',
            prefix: asOptionalString(params.prefix),
            offset: typeof params.offset === 'number' ? params.offset : undefined,
            limit: typeof params.limit === 'number' ? params.limit : undefined,
          }),
        };
      case 'kv.set':
        return {
          result: await moduleApi.mutateData(
            appId,
            { kind: 'kv.set', key: asString(params.key), value: params.value as MiniAppJsonValue },
            { actor: 'app' },
          ),
        };
      case 'kv.delete':
        return {
          result: await moduleApi.mutateData(
            appId,
            { kind: 'kv.delete', key: asString(params.key) },
            { actor: 'app' },
          ),
        };
      case 'tables.list':
        return { result: await moduleApi.queryData(appId, { kind: 'tables.list' }) };
      case 'table.list':
        return {
          result: await moduleApi.queryData(appId, {
            kind: 'table.list',
            table: asString(params.table),
            options: asObject(params.options) as MiniAppTableListOptions | undefined,
          }),
        };
      case 'table.get':
        return {
          result: await moduleApi.queryData(appId, {
            kind: 'table.get',
            table: asString(params.table),
            id: asString(params.id),
          }),
        };
      case 'table.query':
        return {
          result: await moduleApi.queryData(appId, {
            kind: 'table.query',
            table: asString(params.table),
            query: (asObject(params.query) ?? {}) as MiniAppTableQuery,
          }),
        };
      case 'table.insert':
        return {
          result: await moduleApi.mutateData(
            appId,
            {
              kind: 'table.insert',
              table: asString(params.table),
              id: asOptionalString(params.id),
              data: params.data as MiniAppJsonObject,
            },
            { actor: 'app' },
          ),
        };
      case 'table.update':
        return {
          result: await moduleApi.mutateData(
            appId,
            {
              kind: 'table.update',
              table: asString(params.table),
              id: asString(params.id),
              patch: params.patch as MiniAppJsonObject,
              merge: params.merge === false ? false : undefined,
            },
            { actor: 'app' },
          ),
        };
      case 'table.delete':
        return {
          result: await moduleApi.mutateData(
            appId,
            { kind: 'table.delete', table: asString(params.table), id: asString(params.id) },
            { actor: 'app' },
          ),
        };
      case 'table.clear':
        return {
          result: await moduleApi.mutateData(
            appId,
            { kind: 'table.clear', table: asString(params.table) },
            { actor: 'app' },
          ),
        };
      case 'undo':
        return {
          result: await moduleApi.undoMutation(appId, asOptionalString(params.mutationId), 'app'),
        };
      case 'notify': {
        const message = asString(params.message).trim().slice(0, 160);
        const tone = normalizeMiniAppNotifyTone(params.tone);
        return { result: { ok: true }, ...(message ? { notify: { message, tone } } : {}) };
      }
    }
  }

  const moduleApi: MiniAppsModule = {
    list: (options) => store.listApps(options),

    get: (appId) => store.getAppDetail(appId),

    async findBySourceFile(fileEntryId) {
      return store.findAppBySourceFile(fileEntryId, await deps.files.getLibraryFileId(fileEntryId));
    },

    async saveFromFile(input) {
      const resolved = await deps.files.resolve(input.fileEntryId as FileEntryId);
      if (!resolved) {
        throw new MiniAppProtocolError('not_found', 'Source HTML file is unavailable.');
      }
      if (!isHtmlFile(resolved.entry.filename, resolved.entry.mediaType)) {
        throw new MiniAppProtocolError(
          'invalid_input',
          'Only standalone HTML files can be saved as Mini Apps.',
        );
      }
      const html = await deps.files.readText(resolved.uri, MINI_APP_MAX_HTML_BYTES);
      return moduleApi.saveHtml({
        html,
        existingAppId: input.existingAppId,
        sourceFileEntryId: resolved.entry.id,
        sourceFilename: resolved.entry.filename,
        name: input.name,
        description: input.description,
        icon: input.icon,
        tone: input.tone,
        pinnedToMore: input.pinnedToMore,
        summary: input.summary,
      });
    },

    async saveHtml(input) {
      const derivedName = input.existingAppId
        ? input.name
        : input.name?.trim() ||
          extractHtmlTitle(input.html) ||
          (input.sourceFilename ? stripHtmlExtension(input.sourceFilename) : 'Mini App');
      const sourceLibraryFileId = input.sourceFileEntryId
        ? await deps.files.getLibraryFileId(input.sourceFileEntryId)
        : input.sourceFileEntryId;
      const saved = await store.saveAppVersion({
        ...input,
        sourceLibraryFileId,
        name: derivedName,
      });
      emit({ appId: saved.id, kind: input.existingAppId ? 'version' : 'saved' });
      return saved;
    },

    async updateMetadata(appId, patch) {
      const updated = await store.updateMetadata(appId, patch);
      emit({ appId: updated.id, kind: 'metadata' });
      return updated;
    },

    setPinned: (appId, pinned) => moduleApi.updateMetadata(appId, { pinnedToMore: pinned }),

    listVersions: (appId) => store.listVersions(appId),

    getVersionHtml: (appId, version) => store.getVersionHtml(appId, version),

    async restoreVersion(appId, version) {
      const restored = await store.restoreVersion(appId, version);
      emit({ appId: restored.id, kind: 'version' });
      return restored;
    },

    async delete(appId) {
      const removed = await store.deleteApp(appId);
      if (removed) emit({ appId, kind: 'deleted' });
      return removed;
    },

    async queryData(appId, request) {
      await requireAppExists(appId);
      return storage.query(appId, request);
    },

    async mutateData(appId, op, meta) {
      await requireAppExists(appId);
      const result = await storage.mutate(appId, op, meta);
      if (result.mutationId) {
        emit({
          appId,
          kind: 'data-mutated',
          actor: meta.actor,
          mutationId: result.mutationId,
          summary: result.summary,
        });
      }
      return result;
    },

    async listMutations(appId, limit) {
      await requireAppExists(appId);
      return storage.listMutations(appId, limit);
    },

    async undoMutation(appId, mutationId, actor = 'user') {
      await requireAppExists(appId);
      const result = await storage.undo(appId, mutationId);
      if (result.undone) {
        emit({
          appId,
          kind: 'data-undone',
          actor,
          mutationId: result.mutationId,
          summary: result.summary ?? undefined,
        });
      }
      return result;
    },

    async handleBridgeRequest(appId, request): Promise<MiniAppBridgeHandleResult> {
      try {
        const { notify, result } = await dispatchBridgeMethod(appId, request);
        return {
          response: { id: request.id, ok: true, result },
          ...(notify ? { notify } : {}),
        };
      } catch (error) {
        return { response: toMiniAppBridgeErrorResponse(request.id, error) };
      }
    },

    async exportArchive(appId, options) {
      const detail = await store.getAppDetail(appId);
      if (!detail) {
        throw new MiniAppProtocolError('not_found', `Mini App "${appId}" was not found.`);
      }
      const snapshots = await store.listVersionSnapshots(appId);
      const data = options?.includeData === false ? undefined : await storage.exportData(appId);
      const content = encodeCherryAppArchive({
        manifest: {
          name: detail.app.name,
          description: detail.app.description,
          icon: detail.app.icon,
          tone: detail.app.tone,
          pinnedToMore: detail.app.pinnedToMore,
          sourceFilename: detail.app.sourceFilename,
        },
        html: detail.html,
        versions: snapshots.map(({ version, html, summary, createdAt }) => ({
          version,
          html,
          summary,
          createdAt,
        })),
        data,
        exportedAt: deps.now ? deps.now() : Date.now(),
      });
      return { filename: createArchiveFilename(detail.app.name), content };
    },

    async importArchive(rawJson) {
      const created = await store.importArchive(decodeCherryAppArchive(rawJson));
      emit({ appId: created.id, kind: 'saved' });
      return created;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return moduleApi;
}
