import { fromByteArray } from 'base64-js';

import type { WorkspaceConnection } from '@/backend/services/runtimePlugins';
import { PluginError } from '@/shared/contracts/plugins';

import {
  createPluginClientContext,
  type PluginClientAuthorizations,
} from './createBuiltInMcpClient';

const origin = 'https://github.com';
const encoder = new TextEncoder();

export type GithubGitAccess = { read: boolean; push: boolean };

function failure(
  status: number,
  message = 'Check the GitHub connection and repository permissions in Cherry.',
) {
  return { status, type: 'text/plain', body: encoder.encode(message) };
}

// Only a validated repository and service select the URL. Neither guest headers nor
// redirects can select a credential destination. Native code owns the binary stream.
export function createGithubGitConnection(
  repository: string,
  access: GithubGitAccess,
  authorizations: PluginClientAuthorizations,
  resolveGrant: (tool: 'push_files' | 'get_file_contents', signal: AbortSignal) => Promise<string>,
): WorkspaceConnection {
  if (!/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(repository) || /\/\.{1,2}$/.test(repository))
    throw new PluginError('authorization', 'Invalid GitHub repository.');
  return {
    mode: 'git',
    async request(method, path, prefix, signal) {
      const discovery = method === 'GET';
      const match = discovery
        ? /^\/([^/]+\/[^/]+)\/info\/refs\?service=(git-(?:upload|receive)-pack)$/.exec(path)
        : /^\/([^/]+\/[^/]+)\/(git-(?:upload|receive)-pack)$/.exec(path);
      if (!match || (discovery && prefix.length)) return failure(400, 'Invalid Git request.');
      const name = match[1].toLowerCase();
      const service = match[2];
      const write = service === 'git-receive-pack';
      if (
        !(write ? access.push : access.read) ||
        (name !== repository.toLowerCase() && name !== repository.toLowerCase() + '.git')
      )
        return failure(403);
      const tool = write ? 'push_files' : 'get_file_contents';
      const type = 'application/x-' + service;
      const expected = type + (discovery ? '-advertisement' : '-result');
      const phase = discovery ? 'reference discovery' : write ? 'push' : 'fetch';
      const uncertain = write && !discovery ? ' Check the remote branch before retrying.' : '';
      signal.throwIfAborted();
      try {
        const id = await resolveGrant(tool, signal);
        const context = await createPluginClientContext('github', id, signal, authorizations);
        const credential = await context.getCredential(signal);
        const headers = new Headers();
        await context.authorization.apply(credential, { url: new URL(origin), headers, signal });
        const bearer = headers.get('Authorization');
        if (!bearer?.startsWith('Bearer ')) return failure(403);
        const authorization =
          'Basic ' + fromByteArray(encoder.encode('x-access-token:' + bearer.slice(7)));
        await context.assertAuthorized();
        if ((await resolveGrant(tool, signal)) !== id) return failure(403);
        signal.throwIfAborted();
        return {
          url:
            origin +
            '/' +
            repository +
            '.git/' +
            (discovery ? 'info/refs?service=' + service : service),
          headers: {
            Authorization: authorization,
            Accept: discovery ? '*/*' : expected,
            ...(!discovery && { 'Content-Type': type + '-request' }),
            ...(!write &&
              prefix[0] === 0x1f &&
              prefix[1] === 0x8b && { 'Content-Encoding': 'gzip' }),
          },
          async verify(status: number, contentType: string) {
            const failed = (code: number, detail: string) =>
              failure(code, 'GitHub ' + phase + ' ' + detail + uncertain);
            if (status === -1) return failed(504, 'timed out waiting for network activity.');
            if (status === 0) return failed(503, 'connection interrupted.');
            if (status === 401) await context.rejectCredential?.(credential);
            if (status >= 300 && status < 400) return failed(403, 'redirect refused.');
            if (status !== 200)
              return failed(
                status >= 400 && status < 600 ? status : 502,
                'returned HTTP ' + status + '.',
              );
            if (contentType.split(';')[0].trim().toLowerCase() !== expected)
              return failed(502, 'returned an unexpected content type.');
            try {
              await context.assertAuthorized();
              if ((await resolveGrant(tool, signal)) !== id)
                return failed(403, 'authorization changed.');
            } catch {
              return failed(403, 'authorization unavailable.');
            }
            return { status: 200, type: expected, body: new Uint8Array() };
          },
        };
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof PluginError && error.reason === 'network')
          return failure(503, 'Network unavailable during GitHub authorization.');
        return failure(
          403,
          'Cherry could not authorize GitHub ' + phase + '. Check the connected account.',
        );
      }
    },
  };
}
