import { createFetchBridge } from '@/backend/services/http';
import { McpAuthorizationError, type McpAuthorizationStage } from '@/shared/contracts/mcp';

export function assertMcpOAuthUrl(
  value: string | URL,
  stage: McpAuthorizationStage = 'configuration',
): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new McpAuthorizationError('configuration', {
      stage,
      detailCode: 'invalid_url',
      cause: new Error('Invalid OAuth URL'),
    });
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new McpAuthorizationError('configuration', {
      stage,
      detailCode: 'https_required',
      cause: new Error('OAuth URL must use HTTPS'),
    });
  }
  if (url.username || url.password || url.hash) {
    throw new McpAuthorizationError('configuration', {
      stage,
      detailCode: 'invalid_url',
      cause: new Error('OAuth URL must not include credentials or a fragment'),
    });
  }
  return url;
}

/** Adapt SDK metadata/form requests to the shared non-streaming HTTP transport. */
export function createMcpOAuthFetch(): typeof globalThis.fetch {
  return createFetchBridge({
    assertUrl: assertMcpOAuthUrl,
    unsupportedMethodError: () =>
      new McpAuthorizationError('configuration', {
        stage: 'configuration',
        detailCode: 'unsupported_method',
        cause: new Error('Unsupported OAuth HTTP method'),
      }),
    maxResponseBytes: 512 * 1024,
    timeoutMs: 30_000,
  });
}
