import { fromByteArray, toByteArray } from 'base64-js';
import { z } from 'zod';

import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { RuntimePluginError } from '@/shared/contracts/runtimePlugins';

import type { NativeWorkspaceRunner } from '../../../../../modules/workspace-runner';

const requestSchema = z.strictObject({
  method: z.enum(['GET', 'POST']),
  path: z.string(),
  length: z.int().min(-1).default(0),
  body: z.string().max(4),
});
const responseSchema = z.strictObject({ status: z.int(), type: z.string() });

type Reply = { type: string; body: Uint8Array; status: number };
type Stream = {
  url: string;
  headers: Record<string, string>;
  verify(status: number, type: string): Promise<Reply>;
};

export type WorkspaceConnection = {
  mode: 'git' | 'tool';
  request(
    method: 'GET' | 'POST',
    path: string,
    prefix: Uint8Array,
    signal: AbortSignal,
  ): Promise<Reply | Stream>;
};

function failure(status: number, message: string): Reply {
  return { status, type: 'text/plain', body: new TextEncoder().encode(message) };
}

/** This listener only exists while the native worker owns the foreground operation. */
export async function withConnection<T extends { stderr: string; exitCode: number | null }>(
  native: NativeWorkspaceRunner,
  id: string,
  connection: WorkspaceConnection,
  signal: AbortSignal,
  run: () => Promise<T>,
): Promise<T> {
  if (!native.addListener || !native.reply || (connection.mode === 'git' && !native.startGit))
    throw new RuntimePluginError('unavailable');
  const done = new AbortController();
  const linked = linkAbortSignals([done.signal, signal]);
  let verify: Stream['verify'] | undefined;
  let diagnostic: string | undefined;
  const respond = async (key: string, request: string): Promise<Reply> => {
    linked.signal.throwIfAborted();
    const input = JSON.parse(request);
    if (verify && 'status' in input) {
      const { status, type } = responseSchema.parse(input);
      return verify(status, type);
    }
    verify = undefined;
    diagnostic = undefined;
    const { method, path, length, body } = requestSchema.parse(input);
    const prefix = toByteArray(body);
    if ((method === 'GET' && length !== 0) || prefix.length > 2)
      return failure(400, 'Invalid request framing.');
    const result = await connection.request(method, path, prefix, linked.signal);
    if ('status' in result) return result;
    linked.signal.throwIfAborted();
    // Only this native call receives credentials. Never serialize them into workspaceReply.
    if (connection.mode !== 'git' || !native.startGit?.(key, result.url, result.headers, length))
      return failure(503, 'The Git transfer is no longer active.');
    verify = result.verify;
    return { status: 100, type: '', body: new Uint8Array() };
  };
  let pending: Promise<void> | undefined;
  const listener = native.addListener('onWorkspaceRequest', (event) => {
    if (event.id !== id || linked.signal.aborted) return;
    pending = respond(event.key, event.request)
      .catch(() => failure(500, 'Cherry could not complete the plugin request.'))
      .then(({ status, type, body }) => {
        if (linked.signal.aborted) return;
        // Git's RPC errors often discard the HTTP body. Retain only our own safe diagnostic.
        if (connection.mode === 'git' && status >= 400) diagnostic = new TextDecoder().decode(body);
        try {
          native.reply?.(event.key, JSON.stringify({ status, type, body: fromByteArray(body) }));
        } catch {
          native.cancel(id);
        }
      });
  });
  try {
    const result = await run();
    if (diagnostic && result.exitCode !== 0 && !result.stderr.includes(diagnostic))
      return { ...result, stderr: (result.stderr + '\n' + diagnostic).trim() };
    return result;
  } finally {
    listener.remove();
    done.abort();
    linked.dispose();
    await pending;
  }
}
