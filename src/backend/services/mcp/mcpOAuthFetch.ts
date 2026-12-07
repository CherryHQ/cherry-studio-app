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
      reason: 'invalid_url',
    });
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new McpAuthorizationError('configuration', {
      stage,
      reason: 'https_required',
    });
  }
  if (url.username || url.password || url.hash) {
    throw new McpAuthorizationError('configuration', {
      stage,
      reason: 'invalid_url',
    });
  }
  return url;
}

/** Adapt SDK metadata/form requests to the shared non-streaming HTTP transport. */
export function createMcpOAuthFetch(): typeof globalThis.fetch {
  return createFetchBridge({
    assertUrl: assertMcpOAuthUrl,
    unsupportedMethodError: () => new McpAuthorizationError('configuration'),
    maxResponseBytes: 512 * 1024,
    timeoutMs: 30_000,
  });
}
