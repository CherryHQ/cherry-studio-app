import { fromByteArray } from 'base64-js';

import { createHttpClient } from '@/backend/services/http';
import type { WorkspaceConnection } from '@/backend/services/runtimePlugins';
import { PluginError } from '@/shared/contracts/plugins';

import {
  createPluginClientContext,
  type PluginClientAuthorizations,
} from './createBuiltInMcpClient';

const origin = 'https://github.com';
const limit = 16 * 1024 * 1024;
const encoder = new TextEncoder();

export type GithubGitAccess = { read: boolean; push: boolean };

function failure(status: number) {
  return {
    status,
    type: 'text/plain',
    body: encoder.encode(
      'Check the GitHub connection and repository permissions in Cherry. Check remote state before retrying.',
    ),
  };
}

// Rebuild each smart-HTTP request from the approved repository and service.
// Neither the guest's headers nor an upstream redirect can select a credential destination.
export function createGithubGitConnection(
  repository: string,
  access: GithubGitAccess,
  authorizations: PluginClientAuthorizations,
  resolveGrant: (tool: 'push_files' | 'get_file_contents', signal: AbortSignal) => Promise<string>,
): WorkspaceConnection {
  if (!/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(repository) || /\/\.{1,2}$/.test(repository))
    throw new PluginError('authorization', 'Invalid GitHub repository.');
  const http = createHttpClient({
    baseUrl: origin,
    serviceName: 'github',
    operation: 'git',
    statusPolicy: 'all',
    timeoutMs: 120_000,
  });
  return {
    mode: 'git',
    async request(method, path, body, signal) {
      const discovery = method === 'GET';
      const match = discovery
        ? /^\/([^/]+\/[^/]+)\/info\/refs\?service=(git-(?:upload|receive)-pack)$/.exec(path)
        : /^\/([^/]+\/[^/]+)\/(git-(?:upload|receive)-pack)$/.exec(path);
      if (!match || (discovery && body.length) || body.length > limit) return failure(400);
      const name = match[1].toLowerCase();
      const service = match[2];
      const write = service === 'git-receive-pack';
      if (
        !(write ? access.push : access.read) ||
        (name !== repository.toLowerCase() && name !== repository.toLowerCase() + '.git')
      )
        return failure(403);
      signal.throwIfAborted();
      const tool = write ? 'push_files' : 'get_file_contents';
      const id = await resolveGrant(tool, signal);
      const context = await createPluginClientContext('github', id, signal, authorizations);
      const credential = await context.getCredential(signal);
      const headers = new Headers();
      await context.authorization.apply(credential, { url: new URL(origin), headers, signal });
      const bearer = headers.get('Authorization');
      if (!bearer?.startsWith('Bearer ')) return failure(403);
      const authorization =
        'Basic ' + fromByteArray(encoder.encode('x-access-token:' + bearer.slice(7)));
      const type = 'application/x-' + service;
      await context.assertAuthorized();
      if ((await resolveGrant(tool, signal)) !== id) return failure(403);
      signal.throwIfAborted();
      const response = await http.request<ArrayBuffer>({
        path: '/' + repository + '.git/' + (discovery ? 'info/refs' : service),
        logPath: '/git',
        redirect: 'error',
        credentials: 'omit',
        responseType: 'arraybuffer',
        maxResponseBytes: limit,
        signal,
        headers: {
          Authorization: authorization,
          Accept: discovery ? '*/*' : type + '-result',
          ...(!discovery && { 'Content-Type': type + '-request' }),
          // Git compresses larger fetch negotiations. Plain requests start with an ASCII pkt-line.
          ...(!write && body[0] === 0x1f && body[1] === 0x8b && { 'Content-Encoding': 'gzip' }),
        },
        ...(discovery
          ? { method: 'GET', query: { service } }
          : { method: 'POST', body: new Uint8Array(body).buffer }),
      });
      if (response.status === 401) await context.rejectCredential?.(credential);
      if (response.status !== 200) return failure(response.status === 404 ? 404 : 403);
      const expected = type + (discovery ? '-advertisement' : '-result');
      if (response.headers['content-type']?.split(';')[0] !== expected) return failure(502);
      await context.assertAuthorized();
      return { status: 200, type: expected, body: new Uint8Array(response.data) };
    },
  };
}
