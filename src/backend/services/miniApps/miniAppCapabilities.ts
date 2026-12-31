import { v4 as uuid } from 'uuid';

import {
  createHttpClient,
  isHttpError,
  isPublicWebUrl,
  type HttpMethod,
} from '@/backend/services/http';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import type { MiniAppConfirmationDetail, MiniAppHostCallbacks } from '@/shared/contracts/miniApps';
import {
  decodeBase64ToBytes,
  encodeBytesToBase64,
  MINI_APP_LIMITS,
  MINI_APP_PERMISSION_LEAVES,
  MiniAppError,
  type MiniAppAiChatRequest,
  type MiniAppCapabilityMethod,
  type MiniAppModelSlot,
  type MiniAppNetworkFetchRequest,
  type MiniAppNetworkFetchResponse,
  type MiniAppPermissionLeaf,
  type MiniAppRecord,
} from '@/shared/miniApp';

import type { MiniAppAiRunner } from './miniAppAiRunner';
import type { MiniAppHostCapabilityRunner } from './miniAppHostCapabilities';
import type { MiniAppStore, MiniAppWriteAccess } from './MiniAppStore';
import { MiniAppVoice, type MiniAppVoicePort } from './miniAppVoice';

const FORBIDDEN_REQUEST_HEADERS = new Set([
  'host',
  'cookie',
  'origin',
  'referer',
  'connection',
  'content-length',
  'transfer-encoding',
  'upgrade',
  'keep-alive',
  'te',
  'trailer',
]);

const ALLOWED_FETCH_METHODS = new Set<HttpMethod>([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
]);

const NETWORK_RATE_WINDOW_MS = 60_000;

export type MiniAppCapabilityDispatcherDeps = {
  store: MiniAppStore;
  voice?: () => MiniAppVoicePort;
  aiRunner: MiniAppAiRunner;
  hostCapabilities?: MiniAppHostCapabilityRunner;
  hostVersion: string;
  locale: () => string;
  now?: () => number;
};

const hostPermissions = new Map<string, MiniAppPermissionLeaf>([
  ['web_search', 'host.webSearch'],
  ['web_fetch', 'host.webFetch'],
  ['translate', 'host.translate'],
  ['generate_image', 'host.generateImage'],
]);

// Local mutations observe cancellation before committing. A later abort must
// never turn a successful commit into a retryable failure.
const dataWrites = {
  'db.insert': ['db.write'],
  'db.update': ['db.write'],
  'db.delete': ['db.write'],
  'db.batch': ['db.write'],
  'storage.set': ['storage.set'],
  'storage.delete': ['storage.delete'],
  'file.save': ['file.save'],
  'file.delete': ['file.delete'],
  'media.pickImage': ['media.pickImage'],
  'media.takePhoto': ['media.takePhoto'],
  'media.pickFile': ['media.pickFile'],
} as const;

// One policy for every bridge method. Empty lists are public, each other list
// requires at least one grant. Parameter-dependent operations narrow this below.
const permissions: Record<MiniAppCapabilityMethod, readonly MiniAppPermissionLeaf[]> = {
  ...dataWrites,
  'app.getInfo': [],
  'app.getPermissions': [],
  'ai.chat': ['ai.chat'],
  'ai.cancel': ['ai.chat'],
  'ai.getCapabilities': ['ai.chat'],
  'db.query': ['db.read'],
  'db.count': ['db.read'],
  'db.aggregate': ['db.read'],
  'storage.get': ['storage.get'],
  'storage.keys': ['storage.keys'],
  'storage.usage': ['storage.get', 'storage.set', 'storage.delete', 'storage.keys'],
  'file.load': ['file.load'],
  'file.list': ['file.list'],
  'file.export': ['file.export'],
  'file.usage': ['file.save', 'file.load', 'file.list', 'file.delete', 'file.export'],
  'voice.speak': ['voice.speak'],
  'voice.stopSpeaking': ['voice.speak'],
  'voice.listVoices': ['voice.speak'],
  'voice.dictate': ['voice.dictate'],
  'voice.stopDictation': ['voice.dictate'],
  'voice.transcribe': ['voice.transcribe'],
  'voice.getCapabilities': ['voice.speak', 'voice.dictate', 'voice.transcribe'],
  'network.fetch': ['network.fetch'],
  'notification.show': ['notification.show'],
  'clipboard.read': ['clipboard.read'],
  'clipboard.write': ['clipboard.write'],
  'host.getCapabilities': [],
  'host.invoke': [...hostPermissions.values()],
  'host.listMcpTools': ['host.mcp'],
  'host.callMcpTool': ['host.mcp'],
};

export class MiniAppCapabilityDispatcher {
  private readonly voice: MiniAppVoice;
  private readonly calls = new Map<string, AbortController>();
  private readonly prompting = new Set<string>();
  private readonly networkTimestamps = new Map<string, number[]>();
  private readonly now: () => number;

  constructor(private readonly deps: MiniAppCapabilityDispatcherDeps) {
    this.voice = new MiniAppVoice(deps.store, deps.voice);
    this.now = deps.now ?? Date.now;
  }

  cancelAppCalls(appId: string): void {
    this.calls.get(appId)?.abort();
    this.calls.delete(appId);
    this.deps.aiRunner.cancelAppCalls(appId);
    this.deps.hostCapabilities?.cancelAppCalls(appId);
  }

  dispose() {
    for (const appId of this.calls.keys()) this.cancelAppCalls(appId);
  }

  async invoke(
    record: MiniAppRecord,
    method: MiniAppCapabilityMethod,
    params: Record<string, unknown>,
    host: MiniAppHostCallbacks,
    caller?: AbortSignal,
  ) {
    const controller = this.calls.get(record.id) ?? new AbortController();
    this.calls.set(record.id, controller);
    const linked = linkAbortSignals(caller ? [controller.signal, caller] : [controller.signal]);
    try {
      linked.signal.throwIfAborted();
      const result = await this.dispatch(record, method, params, host, linked.signal);
      if (!Object.hasOwn(dataWrites, method)) linked.signal.throwIfAborted();
      return result;
    } catch (error) {
      if (linked.signal.aborted) throw new MiniAppError('Cancelled', 'Operation cancelled.');
      if (error instanceof MiniAppError) throw error;
      throw new MiniAppError('Internal', 'MiniApp operation failed.', { cause: error });
    } finally {
      linked.dispose();
    }
  }

  private async dispatch(
    record: MiniAppRecord,
    method: MiniAppCapabilityMethod,
    params: Record<string, unknown>,
    host: MiniAppHostCallbacks,
    signal: AbortSignal,
  ): Promise<unknown> {
    const granted = new Set<MiniAppPermissionLeaf>(record.grantedPermissions);

    if (typeof method !== 'string' || !Object.hasOwn(permissions, method))
      throw new MiniAppError('PermissionDenied', 'Unknown MiniApp method.');
    const required = permissions[method];
    if (required.length) requireAnyPermission(granted, required);
    const writeAccess: MiniAppWriteAccess = {
      signal,
      authorize(current) {
        if (current.runtimeKey !== host.runtimeKey)
          throw new MiniAppError('Cancelled', 'The installed app changed. Reload it.');
        const active = new Set(current.grantedPermissions);
        requireAnyPermission(active, required);
        if (method.startsWith('media.')) requirePermission(active, 'file.save');
      },
    };
    const foreground = () => {
      signal.throwIfAborted();
      if (!host.isForegroundVisible())
        throw new MiniAppError('PermissionDenied', 'This operation requires a visible MiniApp.');
    };
    if (
      !/^(app|storage|db)\./.test(method) &&
      (!method.startsWith('file.') || method === 'file.export')
    )
      foreground();
    const confirm = async (
      permission: MiniAppPermissionLeaf,
      detail: MiniAppConfirmationDetail,
    ) => {
      foreground();
      if (this.prompting.has(record.id))
        throw new MiniAppError('RateLimited', 'Confirmation in progress.');
      this.prompting.add(record.id);
      try {
        if (!(await host.confirm?.(permission, detail)))
          throw new MiniAppError('PermissionDenied', 'Operation declined.');
        foreground();
      } finally {
        this.prompting.delete(record.id);
      }
    };

    switch (method) {
      case 'db.query':
      case 'db.count':
      case 'db.aggregate':
        return this.deps.store.readRecords(record.id, method, params);
      case 'db.insert':
      case 'db.update':
      case 'db.delete':
      case 'db.batch':
        return this.deps.store.writeRecords(record.id, method, params, writeAccess);
      case 'voice.transcribe':
        requirePermission(granted, 'file.load');
        return this.voice.invoke(record, method, params, signal, confirm);
      case 'voice.getCapabilities':
      case 'voice.listVoices':
      case 'voice.speak':
      case 'voice.stopSpeaking':
      case 'voice.dictate':
      case 'voice.stopDictation':
        return this.voice.invoke(record, method, params, signal, confirm);
      case 'media.pickImage':
      case 'media.takePhoto':
      case 'media.pickFile': {
        requirePermission(granted, 'file.save');
        if (!host.pickMedia) throw new MiniAppError('Unavailable', 'Picker unavailable.');
        const selection = await host.pickMedia(method);
        if (!selection) return null;
        foreground();
        const name = uuid() + '.' + selection.extension;
        await this.deps.store.fileSave(record.id, name, selection.bytes, writeAccess);
        return { name, mediaType: selection.mediaType, size: selection.bytes.length };
      }
      case 'app.getInfo':
        return {
          appId: record.id,
          version: record.manifest.version,
          hostVersion: this.deps.hostVersion,
          locale: this.deps.locale(),
        };

      case 'app.getPermissions': {
        const map: Record<string, boolean> = {};
        for (const leaf of MINI_APP_PERMISSION_LEAVES) {
          map[leaf] = granted.has(leaf);
        }
        return map;
      }

      case 'ai.getCapabilities': {
        const slot = params.model === 'quick' ? 'quick' : 'default';
        return this.deps.aiRunner.getCapabilities(record, slot as MiniAppModelSlot, signal);
      }

      case 'ai.chat': {
        const callId = typeof params.callId === 'string' ? params.callId : '';
        const request = params.request as MiniAppAiChatRequest | undefined;
        if (!request || typeof request !== 'object') {
          throw new MiniAppError('InvalidArgument', 'ai.chat requires a request object.');
        }
        return this.deps.aiRunner.chat({
          app: record,
          callId,
          request,
          onChunk: (chunk) => host.onAiChunk?.(callId, chunk),
          signal,
        });
      }

      case 'ai.cancel': {
        const callId = typeof params.callId === 'string' ? params.callId : '';
        if (!callId) throw new MiniAppError('InvalidArgument', 'ai.cancel requires callId.');
        return this.deps.aiRunner.cancel(record.id, callId);
      }

      case 'storage.get':
        return this.deps.store.storageGet(record.id, requireStringParam(params.key, 'key'));

      case 'storage.set':
        return this.deps.store.storageSet(
          record.id,
          requireStringParam(params.key, 'key'),
          requireStringParam(params.value, 'value'),
          writeAccess,
        );

      case 'storage.delete':
        return this.deps.store.storageDelete(
          record.id,
          requireStringParam(params.key, 'key'),
          writeAccess,
        );

      case 'storage.keys':
        return this.deps.store.storageKeys(record.id);

      case 'storage.usage':
        return this.deps.store.storageUsage(record.id);

      case 'file.save': {
        const name = requireStringParam(params.name, 'name');
        const data = requireStringParam(params.data, 'data');
        const bytes = decodeBase64ToBytes(data);
        if (!bytes) {
          throw new MiniAppError('InvalidArgument', 'file.save data must be valid base64.');
        }
        return this.deps.store.fileSave(record.id, name, bytes, writeAccess);
      }

      case 'file.load': {
        const name = requireStringParam(params.name, 'name');
        const bytes = await this.deps.store.fileLoad(record.id, name);
        return { data: bytes ? encodeBytesToBase64(bytes) : null };
      }

      case 'file.list':
        return this.deps.store.fileList(record.id);

      case 'file.delete':
        return this.deps.store.fileDelete(
          record.id,
          requireStringParam(params.name, 'name'),
          writeAccess,
        );

      case 'file.usage':
        return this.deps.store.fileUsage(record.id);

      case 'file.export': {
        const name = requireStringParam(params.name, 'name');
        const uri = await this.deps.store.getSavedFileUri(record.id, name);
        if (!uri) {
          throw new MiniAppError('Unavailable', `File "${name}" was not found.`);
        }
        if (!host.exportFile) {
          throw new MiniAppError('Unavailable', 'File export is unavailable in this host.');
        }
        const options =
          params.options && typeof params.options === 'object'
            ? (params.options as Record<string, unknown>)
            : {};
        const suggestedName =
          typeof options.suggestedName === 'string' && options.suggestedName.trim()
            ? options.suggestedName.trim()
            : name;
        foreground();
        return host.exportFile({ uri, suggestedName });
      }

      case 'network.fetch': {
        const request = params.request as MiniAppNetworkFetchRequest | undefined;
        if (!request || typeof request !== 'object') {
          throw new MiniAppError('InvalidArgument', 'network.fetch requires a request object.');
        }
        return this.executeNetworkFetch(record, request, signal);
      }

      case 'clipboard.read': {
        if (!host.readClipboard) {
          throw new MiniAppError('Unavailable', 'Clipboard access is unavailable.');
        }
        const text = await host.readClipboard();
        return { text };
      }

      case 'clipboard.write': {
        if (!host.writeClipboard) {
          throw new MiniAppError('Unavailable', 'Clipboard access is unavailable.');
        }
        const text = requireStringParam(params.text, 'text');
        await host.writeClipboard(text);
        return { ok: true };
      }

      case 'notification.show': {
        const title = requireStringParam(params.title, 'title').trim();
        if (!title) throw new MiniAppError('InvalidArgument', 'notification.show requires title.');
        const body = typeof params.body === 'string' ? params.body.trim() : undefined;
        if (!host.showNotification) {
          throw new MiniAppError('Unavailable', 'Notifications are unavailable.');
        }
        await host.showNotification({ title, ...(body ? { body } : {}) });
        return { ok: true };
      }

      case 'host.getCapabilities': {
        if (!this.deps.hostCapabilities) return [];
        if (![...hostPermissions.values()].some((leaf) => granted.has(leaf))) return [];
        return (await this.deps.hostCapabilities.getCapabilities()).filter((item) => {
          const leaf = hostPermissions.get(item.id);
          return leaf && granted.has(leaf);
        });
      }

      case 'host.invoke': {
        if (!this.deps.hostCapabilities) {
          throw new MiniAppError('Unavailable', 'Host capabilities are unavailable.');
        }
        const capabilityId = requireStringParam(params.capabilityId, 'capabilityId');
        const args =
          params.args && typeof params.args === 'object' && !Array.isArray(params.args)
            ? (params.args as Record<string, unknown>)
            : {};
        const permission = hostPermissions.get(capabilityId);
        if (!permission) throw new MiniAppError('PermissionDenied', 'Unknown host capability.');
        requirePermission(granted, permission);
        if (permission === 'host.generateImage') await confirm(permission, JSON.stringify(args));
        return this.deps.hostCapabilities.invoke(record.id, capabilityId, args, signal);
      }

      case 'host.listMcpTools': {
        if (!this.deps.hostCapabilities) return [];
        return this.deps.hostCapabilities.listMcpTools(record.id, signal);
      }

      case 'host.callMcpTool': {
        if (!this.deps.hostCapabilities) {
          throw new MiniAppError('Unavailable', 'MCP runtime is unavailable.');
        }
        const serverId = requireStringParam(params.serverId, 'serverId');
        const toolName = requireStringParam(params.toolName, 'toolName');
        const args =
          params.args && typeof params.args === 'object' && !Array.isArray(params.args)
            ? (params.args as Record<string, unknown>)
            : undefined;
        const tools = await this.deps.hostCapabilities.listMcpTools(record.id, signal);
        const tool = tools.find((item) => item.serverId === serverId && item.toolName === toolName);
        if (!tool) throw new MiniAppError('Unavailable', 'Tool unavailable.');
        await confirm(
          'host.mcp',
          [tool.serverName, serverId, tool.toolName, JSON.stringify(args ?? {})].join('\n'),
        );
        return this.deps.hostCapabilities.callMcpTool(
          record.id,
          { serverId, toolName, ...(args ? { args } : {}) },
          signal,
        );
      }
    }
  }

  private async executeNetworkFetch(
    record: MiniAppRecord,
    request: MiniAppNetworkFetchRequest,
    signal: AbortSignal,
  ): Promise<MiniAppNetworkFetchResponse> {
    if (typeof request.url !== 'string' || !request.url.trim()) {
      throw new MiniAppError('InvalidArgument', 'network.fetch requires a URL string.');
    }
    let parsed: URL;
    try {
      parsed = new URL(request.url);
    } catch {
      throw new MiniAppError('InvalidArgument', 'network.fetch URL is invalid.');
    }

    if (parsed.protocol !== 'https:' || parsed.port || !isPublicWebUrl(parsed)) {
      throw new MiniAppError(
        'PermissionDenied',
        'network.fetch only allows standard HTTPS URLs to public hostnames without explicit ports.',
      );
    }

    const host = parsed.hostname.toLowerCase();
    if (!record.networkHosts.includes(host)) {
      throw new MiniAppError(
        'PermissionDenied',
        `Host "${host}" is not declared in manifest.network.`,
      );
    }

    const rawMethod = (request.method ?? 'GET').toUpperCase();
    if (!ALLOWED_FETCH_METHODS.has(rawMethod as HttpMethod)) {
      throw new MiniAppError('InvalidArgument', `Unsupported HTTP method: ${rawMethod}`);
    }
    const method = rawMethod as HttpMethod;

    const headers: Record<string, string> = {};
    if (request.headers !== undefined) {
      if (
        typeof request.headers !== 'object' ||
        request.headers === null ||
        Array.isArray(request.headers)
      ) {
        throw new MiniAppError('InvalidArgument', 'network.fetch headers must be a string map.');
      }
      for (const [key, value] of Object.entries(request.headers)) {
        if (typeof value !== 'string') {
          throw new MiniAppError('InvalidArgument', `Header "${key}" must be a string.`);
        }
        const lower = key.toLowerCase();
        if (
          FORBIDDEN_REQUEST_HEADERS.has(lower) ||
          lower.startsWith('proxy-') ||
          lower.startsWith('sec-')
        ) {
          throw new MiniAppError('PermissionDenied', `Header "${key}" is forbidden in MiniApps.`);
        }
        headers[key] = value;
      }
    }

    let bodyBytes: Uint8Array | undefined;
    if (request.body !== undefined) {
      if (typeof request.body !== 'string') {
        throw new MiniAppError('InvalidArgument', 'network.fetch body must be a base64 string.');
      }
      if (method === 'GET' || method === 'HEAD') {
        throw new MiniAppError('InvalidArgument', `${method} requests cannot include a body.`);
      }
      const decoded = decodeBase64ToBytes(request.body);
      if (!decoded) {
        throw new MiniAppError('InvalidArgument', 'network.fetch body must be valid base64.');
      }
      if (decoded.byteLength > MINI_APP_LIMITS.networkRequestMaxBytes) {
        throw new MiniAppError('QuotaExceeded', 'network.fetch request body exceeds 1 MiB.');
      }
      bodyBytes = decoded;
    }

    // Per-app rolling rate limit
    const now = this.now();
    const recent = (this.networkTimestamps.get(record.id) ?? []).filter(
      (ts) => now - ts < NETWORK_RATE_WINDOW_MS,
    );
    if (recent.length >= MINI_APP_LIMITS.networkRateLimitPerMin) {
      this.networkTimestamps.set(record.id, recent);
      throw new MiniAppError(
        'RateLimited',
        `Network rate limit (${MINI_APP_LIMITS.networkRateLimitPerMin}/min) exceeded.`,
      );
    }
    recent.push(now);
    this.networkTimestamps.set(record.id, recent);

    try {
      const client = createHttpClient({
        baseUrl: parsed.origin,
        serviceName: 'MiniAppNetwork',
        timeoutMs: MINI_APP_LIMITS.networkTimeoutMs,
      });
      const path = `${parsed.pathname || '/'}${parsed.search}`;
      const baseOptions = {
        path,
        logPath: '/miniapp-network',
        credentials: 'omit' as const,
        redirect: 'error' as const,
        headers,
        responseType: 'arraybuffer' as const,
        maxResponseBytes: MINI_APP_LIMITS.networkResponseMaxBytes,
        timeoutMs: MINI_APP_LIMITS.networkTimeoutMs,
        signal,
      };
      const response =
        method === 'GET' || method === 'HEAD'
          ? await client.request<ArrayBuffer>({ ...baseOptions, method })
          : await client.request<ArrayBuffer, Uint8Array | undefined>({
              ...baseOptions,
              method,
              ...(bodyBytes ? { body: bodyBytes } : {}),
            });

      const responseBytes = new Uint8Array(response.data);
      return {
        status: response.status,
        headers: { ...response.headers },
        body: encodeBytesToBase64(responseBytes),
      };
    } catch (error) {
      if (signal.aborted) {
        throw new MiniAppError('Cancelled', 'Network request was cancelled.');
      }
      if (isHttpError(error) && error.status !== undefined) {
        const errorBytes = toBytes(error.details);
        return {
          status: error.status,
          headers: {},
          body: encodeBytesToBase64(errorBytes),
        };
      }
      if (error instanceof MiniAppError) throw error;
      throw new MiniAppError(
        'Unavailable',
        error instanceof Error && error.message ? error.message : 'Network request failed.',
        { cause: error },
      );
    }
  }
}

function toBytes(value: unknown): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Uint8Array) return value;
  if (typeof value === 'string') return new TextEncoder().encode(value);
  return new Uint8Array(0);
}

function requirePermission(
  granted: ReadonlySet<MiniAppPermissionLeaf>,
  leaf: MiniAppPermissionLeaf,
): void {
  if (!granted.has(leaf)) {
    throw new MiniAppError('PermissionDenied', `Missing required permission "${leaf}".`);
  }
}

function requireAnyPermission(
  granted: ReadonlySet<MiniAppPermissionLeaf>,
  leaves: readonly MiniAppPermissionLeaf[],
): void {
  if (!leaves.some((leaf) => granted.has(leaf))) {
    throw new MiniAppError('PermissionDenied', `Missing required permission for this capability.`);
  }
}

function requireStringParam(value: unknown, name: string): string {
  if (typeof value !== 'string') {
    throw new MiniAppError('InvalidArgument', `Parameter "${name}" must be a string.`);
  }
  return value;
}
