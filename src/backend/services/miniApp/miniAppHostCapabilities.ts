/**
 * Orchestrates MiniApp host capability calls and scrubs credentials/secrets before anything
 * leaves the host boundary. Concrete AI/device/MCP tool assembly lives in bootstrap.
 */

import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import {
  MiniAppError,
  type MiniAppHostCapabilitySummary,
  type MiniAppHostMcpToolSummary,
} from '@/shared/miniApp';

const SECRET_KEY_PATTERN =
  /^(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization|x-api-key|password|secret|cookie|set-cookie)$/i;
const MAX_SANITIZE_DEPTH = 24;

const SECRET_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /Basic\s+[A-Za-z0-9._~+/=-]+/gi,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:AIza|ghp_|gho_|ghu_|ghs_|xoxb-|xoxp-)[A-Za-z0-9_-]{8,}\b/g,
  /((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization|x-api-key)\s*[:=]\s*["']?)[^\s"',;}]+/gi,
];

export function redactMiniAppSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix?: string) =>
      typeof prefix === 'string' && prefix.length < match.length
        ? `${prefix}[REDACTED]`
        : '[REDACTED]',
    );
  }
  return out;
}

export function sanitizeMiniAppHostValue(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === 'string') return redactMiniAppSecrets(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_SANITIZE_DEPTH || seen.has(value)) return undefined;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeMiniAppHostValue(item, depth + 1, seen));
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return value;
    }
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeMiniAppHostValue(entry, depth + 1, seen);
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

function toSafeErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return raw ? redactMiniAppSecrets(raw) : fallback;
}

export interface MiniAppHostCapabilityExecutor {
  getCapabilities(): Promise<MiniAppHostCapabilitySummary[]>;
  invoke(
    capabilityId: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown>;
  listMcpTools(signal: AbortSignal): Promise<MiniAppHostMcpToolSummary[]>;
  callMcpTool(
    input: { serverId: string; toolName: string; args?: Record<string, unknown> },
    signal: AbortSignal,
  ): Promise<unknown>;
}

export class MiniAppHostCapabilityRunner {
  private readonly activeControllers = new Map<string, Set<AbortController>>();

  constructor(private readonly executor: MiniAppHostCapabilityExecutor) {}

  cancelAppCalls(appId: string): void {
    const controllers = this.activeControllers.get(appId);
    if (!controllers) return;
    for (const controller of controllers) {
      controller.abort();
    }
    this.activeControllers.delete(appId);
  }

  private async withAppSignal<T>(
    appId: string,
    callerSignal: AbortSignal | undefined,
    fn: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    const set = this.activeControllers.get(appId) ?? new Set<AbortController>();
    set.add(controller);
    this.activeControllers.set(appId, set);
    const linked = linkAbortSignals(
      callerSignal ? [controller.signal, callerSignal] : [controller.signal],
    );
    try {
      return await fn(linked.signal);
    } finally {
      linked.dispose();
      set.delete(controller);
      if (set.size === 0) this.activeControllers.delete(appId);
    }
  }

  async getCapabilities(): Promise<MiniAppHostCapabilitySummary[]> {
    return this.executor.getCapabilities();
  }

  async invoke(
    appId: string,
    capabilityId: string,
    args: Record<string, unknown>,
    callerSignal?: AbortSignal,
  ): Promise<unknown> {
    if (!capabilityId || typeof capabilityId !== 'string') {
      throw new MiniAppError('InvalidArgument', 'host.invoke requires a capabilityId string.');
    }
    return this.withAppSignal(appId, callerSignal, async (signal) => {
      try {
        return sanitizeMiniAppHostValue(await this.executor.invoke(capabilityId, args, signal));
      } catch (error) {
        if (signal.aborted) {
          throw new MiniAppError('Cancelled', `Capability "${capabilityId}" was cancelled.`);
        }
        if (error instanceof MiniAppError) throw error;
        throw new MiniAppError(
          'Internal',
          toSafeErrorMessage(error, `Capability "${capabilityId}" failed.`),
        );
      }
    });
  }

  async listMcpTools(
    appId: string,
    callerSignal?: AbortSignal,
  ): Promise<MiniAppHostMcpToolSummary[]> {
    return this.withAppSignal(appId, callerSignal, async (signal) => {
      const tools = await this.executor.listMcpTools(signal);
      // Enforce secret stripping & field allowlist at the host boundary.
      return tools.map((tool) => ({
        serverId: tool.serverId,
        serverName: tool.serverName,
        ...(tool.pluginId ? { pluginId: tool.pluginId } : {}),
        toolName: tool.toolName,
        displayName: tool.displayName,
        description: redactMiniAppSecrets(tool.description),
        inputSchema: tool.inputSchema,
      }));
    });
  }

  async callMcpTool(
    appId: string,
    input: { serverId: string; toolName: string; args?: Record<string, unknown> },
    callerSignal?: AbortSignal,
  ): Promise<unknown> {
    if (!input.serverId || !input.toolName) {
      throw new MiniAppError('InvalidArgument', 'callMcpTool requires serverId and toolName.');
    }
    return this.withAppSignal(appId, callerSignal, async (signal) => {
      try {
        return sanitizeMiniAppHostValue(await this.executor.callMcpTool(input, signal));
      } catch (error) {
        if (signal.aborted) throw new MiniAppError('Cancelled', 'MCP tool call was cancelled.');
        if (error instanceof MiniAppError) throw error;
        throw new MiniAppError(
          'Internal',
          toSafeErrorMessage(error, `MCP tool "${input.toolName}" failed.`),
        );
      }
    });
  }
}
