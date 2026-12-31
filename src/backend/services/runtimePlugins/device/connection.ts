import { fromByteArray, toByteArray } from 'base64-js';
import { z } from 'zod';

import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { RuntimePluginError } from '@/shared/contracts/runtimePlugins';

import type { NativeWorkspaceRunner } from '../../../../../modules/workspace-runner';

const Request = z.strictObject({
  method: z.enum(['GET', 'POST']),
  path: z.string(),
  body: z.string(),
});

export type WorkspaceConnection = {
  mode: 'git' | 'tool';
  request(
    method: 'GET' | 'POST',
    path: string,
    body: Uint8Array,
    signal: AbortSignal,
  ): Promise<{ type: string; body: Uint8Array; status: number }>;
};

/** This listener only exists while the native worker owns the foreground operation. */
export async function withConnection<T>(
  native: NativeWorkspaceRunner,
  id: string,
  connection: WorkspaceConnection,
  signal: AbortSignal,
  run: () => Promise<T>,
): Promise<T> {
  if (!native.addListener || !native.reply) throw new RuntimePluginError('unavailable');
  const done = new AbortController();
  const linked = linkAbortSignals([done.signal, signal]);
  const respond = async (request: string) => {
    linked.signal.throwIfAborted();
    const { method, path, body } = Request.parse(JSON.parse(request));
    const result = await connection.request(method, path, toByteArray(body), linked.signal);
    return JSON.stringify({ ...result, body: fromByteArray(result.body) });
  };
  let pending: Promise<void> | undefined;
  const listener = native.addListener('onWorkspaceRequest', (event) => {
    if (event.id !== id || linked.signal.aborted) return;
    pending = respond(event.request)
      .catch(() => '')
      .then((value) => {
        if (linked.signal.aborted) return;
        try {
          native.reply?.(event.key, value);
        } catch {
          // A failed bridge reply must wake the worker even if the remote write has completed.
          native.cancel(id);
        }
      });
  });
  try {
    return await run();
  } finally {
    listener.remove();
    done.abort();
    linked.dispose();
    await pending;
  }
}
