import {
  createHttpClient,
  isHttpError,
  isPublicWebUrl,
  type HttpMethod,
} from '@/backend/services/http';
import type { MiniAppHostCallbacks } from '@/shared/contracts/miniApp';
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

import type { FileMiniAppStore } from './FileMiniAppStore';
import type { MiniAppAiRunner } from './miniAppAiRunner';
import type { MiniAppHostCapabilityRunner } from './miniAppHostCapabilities';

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
  store: FileMiniAppStore;
  aiRunner: MiniAppAiRunner;
  hostCapabilities?: MiniAppHostCapabilityRunner;
  hostVersion: string;
  locale: () => string;
  now?: () => number;
};

export class MiniAppCapabilityDispatcher {
  private readonly networkTimestamps = new Map<string, number[]>();
  private readonly activeNetworkControllers = new Map<string, Set<AbortController>>();
  private readonly now: () => number;

  constructor(private readonly deps: MiniAppCapabilityDispatcherDeps) {
    this.now = deps.now ?? Date.now;
  }

  cancelAppCalls(appId: string): void {
    this.deps.aiRunner.cancelAppCalls(appId);
    this.deps.hostCapabilities?.cancelAppCalls(appId);
    const active = this.activeNetworkControllers.get(appId);
    if (!active) return;
    for (const controller of active) {
      controller.abort();
    }
    this.activeNetworkControllers.delete(appId);
  }

  async invoke(
    record: MiniAppRecord,
    method: MiniAppCapabilityMethod,
    params: Record<string, unknown>,
    host: MiniAppHostCallbacks,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const granted = new Set<MiniAppPermissionLeaf>(record.grantedPermissions);

    switch (method) {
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
        requirePermission(granted, 'ai.chat');
        const slot = params.model === 'quick' ? 'quick' : 'default';
        return this.deps.aiRunner.getCapabilities(record, slot as MiniAppModelSlot, signal);
      }

      case 'ai.chat': {
        requirePermission(granted, 'ai.chat');
        if (!host.isForegroundVisible()) {
          throw new MiniAppError(
            'PermissionDenied',
            'MiniApp AI requests require the MiniApp to be visible in the foreground.',
          );
        }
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
        requirePermission(granted, 'storage.get');
        return this.deps.store.storageGet(record.id, requireStringParam(params.key, 'key'));

      case 'storage.set':
        requirePermission(granted, 'storage.set');
        return this.deps.store.storageSet(
          record.id,
          requireStringParam(params.key, 'key'),
          requireStringParam(params.value, 'value'),
        );

      case 'storage.delete':
        requirePermission(granted, 'storage.delete');
        return this.deps.store.storageDelete(record.id, requireStringParam(params.key, 'key'));

      case 'storage.keys':
        requirePermission(granted, 'storage.keys');
        return this.deps.store.storageKeys(record.id);

      case 'storage.usage':
        requireAnyPermission(granted, [
          'storage.get',
          'storage.set',
          'storage.delete',
          'storage.keys',
        ]);
        return this.deps.store.storageUsage(record.id);

      case 'file.save': {
        requirePermission(granted, 'file.save');
        const name = requireStringParam(params.name, 'name');
        const data = requireStringParam(params.data, 'data');
        const bytes = decodeBase64ToBytes(data);
        if (!bytes) {
          throw new MiniAppError('InvalidArgument', 'file.save data must be valid base64.');
        }
        return this.deps.store.fileSave(record.id, name, bytes);
      }

      case 'file.load': {
        requirePermission(granted, 'file.load');
        const name = requireStringParam(params.name, 'name');
        const bytes = await this.deps.store.fileLoad(record.id, name);
        return { data: bytes ? encodeBytesToBase64(bytes) : null };
      }

      case 'file.list':
        requirePermission(granted, 'file.list');
        return this.deps.store.fileList(record.id);

      case 'file.delete':
        requirePermission(granted, 'file.delete');
        return this.deps.store.fileDelete(record.id, requireStringParam(params.name, 'name'));

      case 'file.usage':
        requireAnyPermission(granted, [
          'file.save',
          'file.load',
          'file.list',
          'file.delete',
          'file.export',
        ]);
        return this.deps.store.fileUsage(record.id);

      case 'file.export': {
        requirePermission(granted, 'file.export');
        const name = requireStringParam(params.name, 'name');
        const uri = this.deps.store.getSavedFileUri(record.id, name);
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
        return host.exportFile({ uri, suggestedName });
      }

      case 'network.fetch': {
        requirePermission(granted, 'network.fetch');
        if (!host.isForegroundVisible()) {
          throw new MiniAppError(
            'PermissionDenied',
            'Network requests require the MiniApp to be visible in the foreground.',
          );
        }
        const request = params.request as MiniAppNetworkFetchRequest | undefined;
        if (!request || typeof request !== 'object') {
          throw new MiniAppError('InvalidArgument', 'network.fetch requires a request object.');
        }
        return this.executeNetworkFetch(record, request, signal);
      }

      case 'clipboard.read': {
        requirePermission(granted, 'clipboard.read');
        if (!host.isForegroundVisible()) {
          throw new MiniAppError(
            'PermissionDenied',
            'Clipboard access requires the MiniApp to be active in the foreground.',
          );
        }
        if (!host.readClipboard) {
          throw new MiniAppError('Unavailable', 'Clipboard access is unavailable.');
        }
        const text = await host.readClipboard();
        return { text };
      }

      case 'clipboard.write': {
        requirePermission(granted, 'clipboard.write');
        if (!host.isForegroundVisible()) {
          throw new MiniAppError(
            'PermissionDenied',
            'Clipboard access requires the MiniApp to be active in the foreground.',
          );
        }
        if (!host.writeClipboard) {
          throw new MiniAppError('Unavailable', 'Clipboard access is unavailable.');
        }
        const text = requireStringParam(params.text, 'text');
        await host.writeClipboard(text);
        return { ok: true };
      }

      case 'notification.show': {
        requirePermission(granted, 'notification.show');
        if (!host.isForegroundVisible()) {
          throw new MiniAppError(
            'PermissionDenied',
            'Notifications require the MiniApp to be visible in the foreground.',
          );
        }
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
        return this.deps.hostCapabilities.getCapabilities();
      }

      case 'host.invoke': {
        if (!host.isForegroundVisible()) {
          throw new MiniAppError(
            'PermissionDenied',
            'Host capability calls require the MiniApp to be visible in the foreground.',
          );
        }
        if (!this.deps.hostCapabilities) {
          throw new MiniAppError('Unavailable', 'Host capabilities are unavailable.');
        }
        const capabilityId = requireStringParam(params.capabilityId, 'capabilityId');
        const args =
          params.args && typeof params.args === 'object' && !Array.isArray(params.args)
            ? (params.args as Record<string, unknown>)
            : {};
        return this.deps.hostCapabilities.invoke(record.id, capabilityId, args, signal);
      }

      case 'host.listMcpTools': {
        if (!this.deps.hostCapabilities) return [];
        return this.deps.hostCapabilities.listMcpTools(record.id, signal);
      }

      case 'host.callMcpTool': {
        if (!host.isForegroundVisible()) {
          throw new MiniAppError(
            'PermissionDenied',
            'MCP tool calls require the MiniApp to be visible in the foreground.',
          );
        }
        if (!this.deps.hostCapabilities) {
          throw new MiniAppError('Unavailable', 'MCP runtime is unavailable.');
        }
        const serverId = requireStringParam(params.serverId, 'serverId');
        const toolName = requireStringParam(params.toolName, 'toolName');
        const args =
          params.args && typeof params.args === 'object' && !Array.isArray(params.args)
            ? (params.args as Record<string, unknown>)
            : undefined;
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
    callerSignal?: AbortSignal,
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

    const controller = new AbortController();
    const appControllers =
      this.activeNetworkControllers.get(record.id) ?? new Set<AbortController>();
    appControllers.add(controller);
    this.activeNetworkControllers.set(record.id, appControllers);

    const onCallerAbort = () => controller.abort();
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
    if (callerSignal?.aborted) controller.abort();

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
        signal: controller.signal,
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
      if (controller.signal.aborted) {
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
    } finally {
      callerSignal?.removeEventListener('abort', onCallerAbort);
      appControllers.delete(controller);
      if (appControllers.size === 0) this.activeNetworkControllers.delete(record.id);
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
