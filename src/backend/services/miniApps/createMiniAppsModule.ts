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
  type MiniAppJsonObject,
  type MiniAppJsonValue,
  type MiniAppTableListOptions,
  type MiniAppTableQuery,
} from '@cherrystudio/mini-apps';

import type { DbService } from '@/backend/data/db/DbService';
import type { ResolvedFile } from '@/shared/contracts/file';
import type {
  MiniAppBridgeHandleResult,
  MiniAppChangeEvent,
  MiniAppsModule,
} from '@/shared/contracts/miniApps';
import type { FileEntryId } from '@/shared/data/types/file';

import { SqliteMiniAppStore } from './SqliteMiniAppStore';

export type MiniAppsFilePort = {
  resolve(id: FileEntryId): Promise<ResolvedFile | null>;
  readText(uri: string, maxBytes: number): Promise<string>;
};

export type CreateMiniAppsModuleDependencies = {
  db: Pick<DbService, 'withReadDb' | 'withWriteTx'>;
  files: MiniAppsFilePort;
  assertWritable?: () => void;
  createId?: () => string;
  now?: () => number;
};

function isHtmlFile(filename: string, mediaType: string): boolean {
  const lowerMedia = mediaType.toLowerCase();
  if (lowerMedia.includes('html')) return true;
  return /\.(html?|xhtml)$/i.test(filename);
}

function stripHtmlExtension(filename: string): string {
  const trimmed = filename.trim().replace(/\.(html?|xhtml)$/i, '');
  return trimmed || 'Mini App';
}

function asObject(value: unknown): MiniAppJsonObject | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as MiniAppJsonObject;
}

export function createMiniAppsModule(deps: CreateMiniAppsModuleDependencies): MiniAppsModule {
  const store = new SqliteMiniAppStore({
    db: deps.db,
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

  const moduleApi: MiniAppsModule = {
    list: (options) => store.listApps(options),

    get: (appId) => store.getAppDetail(appId),

    findBySourceFile: (fileEntryId) => store.findAppBySourceFile(fileEntryId),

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
      const derivedName =
        input.name?.trim() || extractHtmlTitle(html) || stripHtmlExtension(resolved.entry.filename);
      return moduleApi.saveHtml({
        html,
        existingAppId: input.existingAppId,
        sourceFileEntryId: resolved.entry.id,
        sourceFilename: resolved.entry.filename,
        name: input.existingAppId ? input.name : derivedName,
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
      const saved = await store.saveAppVersion({
        existingAppId: input.existingAppId,
        html: input.html,
        name: derivedName,
        description: input.description,
        icon: input.icon,
        tone: input.tone,
        pinnedToMore: input.pinnedToMore,
        sourceFileEntryId: input.sourceFileEntryId,
        sourceFilename: input.sourceFilename,
        summary: input.summary,
      });
      emit({
        appId: saved.id,
        kind: input.existingAppId ? 'version' : 'saved',
      });
      return saved;
    },

    async updateMetadata(appId, patch) {
      const updated = await store.updateMetadata(appId, patch);
      emit({ appId: updated.id, kind: 'metadata' });
      return updated;
    },

    async setPinned(appId, pinned) {
      const updated = await store.updateMetadata(appId, { pinnedToMore: pinned });
      emit({ appId: updated.id, kind: 'metadata' });
      return updated;
    },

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
        const params = request.params;
        switch (request.method) {
          case 'kv.get': {
            const result = await moduleApi.queryData(appId, {
              kind: 'kv.get',
              key: typeof params.key === 'string' ? params.key : '',
            });
            return { response: { id: request.id, ok: true, result } };
          }
          case 'kv.list': {
            const result = await moduleApi.queryData(appId, {
              kind: 'kv.list',
              prefix: typeof params.prefix === 'string' ? params.prefix : undefined,
              limit: typeof params.limit === 'number' ? params.limit : undefined,
            });
            return { response: { id: request.id, ok: true, result } };
          }
          case 'kv.set': {
            const result = await moduleApi.mutateData(
              appId,
              {
                kind: 'kv.set',
                key: typeof params.key === 'string' ? params.key : '',
                value: params.value as MiniAppJsonValue,
              },
              { actor: 'app' },
            );
            return { response: { id: request.id, ok: true, result } };
          }
          case 'kv.delete': {
            const result = await moduleApi.mutateData(
              appId,
              {
                kind: 'kv.delete',
                key: typeof params.key === 'string' ? params.key : '',
              },
              { actor: 'app' },
            );
            return { response: { id: request.id, ok: true, result } };
          }
          case 'tables.list': {
            const result = await moduleApi.queryData(appId, { kind: 'tables.list' });
            return { response: { id: request.id, ok: true, result } };
          }
          case 'table.list': {
            const result = await moduleApi.queryData(appId, {
              kind: 'table.list',
              table: typeof params.table === 'string' ? params.table : '',
              options: asObject(params.options) as MiniAppTableListOptions | undefined,
            });
            return { response: { id: request.id, ok: true, result } };
          }
          case 'table.get': {
            const result = await moduleApi.queryData(appId, {
              kind: 'table.get',
              table: typeof params.table === 'string' ? params.table : '',
              id: typeof params.id === 'string' ? params.id : '',
            });
            return { response: { id: request.id, ok: true, result } };
          }
          case 'table.query': {
            const result = await moduleApi.queryData(appId, {
              kind: 'table.query',
              table: typeof params.table === 'string' ? params.table : '',
              query: (asObject(params.query) ?? {}) as MiniAppTableQuery,
            });
            return { response: { id: request.id, ok: true, result } };
          }
          case 'table.insert': {
            const result = await moduleApi.mutateData(
              appId,
              {
                kind: 'table.insert',
                table: typeof params.table === 'string' ? params.table : '',
                id: typeof params.id === 'string' ? params.id : undefined,
                data: params.data as MiniAppJsonObject,
              },
              { actor: 'app' },
            );
            return { response: { id: request.id, ok: true, result } };
          }
          case 'table.update': {
            const result = await moduleApi.mutateData(
              appId,
              {
                kind: 'table.update',
                table: typeof params.table === 'string' ? params.table : '',
                id: typeof params.id === 'string' ? params.id : '',
                patch: params.patch as MiniAppJsonObject,
                merge: params.merge === false ? false : undefined,
              },
              { actor: 'app' },
            );
            return { response: { id: request.id, ok: true, result } };
          }
          case 'table.delete': {
            const result = await moduleApi.mutateData(
              appId,
              {
                kind: 'table.delete',
                table: typeof params.table === 'string' ? params.table : '',
                id: typeof params.id === 'string' ? params.id : '',
              },
              { actor: 'app' },
            );
            return { response: { id: request.id, ok: true, result } };
          }
          case 'table.clear': {
            const result = await moduleApi.mutateData(
              appId,
              {
                kind: 'table.clear',
                table: typeof params.table === 'string' ? params.table : '',
              },
              { actor: 'app' },
            );
            return { response: { id: request.id, ok: true, result } };
          }
          case 'undo': {
            const result = await moduleApi.undoMutation(
              appId,
              typeof params.mutationId === 'string' ? params.mutationId : undefined,
              'app',
            );
            return { response: { id: request.id, ok: true, result } };
          }
          case 'notify': {
            const message =
              typeof params.message === 'string' ? params.message.trim().slice(0, 160) : '';
            const tone = normalizeMiniAppNotifyTone(params.tone);
            return {
              response: { id: request.id, ok: true, result: { ok: true } },
              ...(message ? { notify: { message, tone } } : {}),
            };
          }
        }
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
        versions: snapshots.map((snapshot) => ({
          version: snapshot.version,
          html: snapshot.html,
          summary: snapshot.summary,
          createdAt: snapshot.createdAt,
        })),
        data,
        exportedAt: deps.now ? deps.now() : Date.now(),
      });
      return {
        filename: createArchiveFilename(detail.app.name),
        content,
      };
    },

    async importArchive(rawJson) {
      const decoded = decodeCherryAppArchive(rawJson);
      const created = await store.importArchive(decoded);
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
