import type { McpServer, RemoteMcpServer } from '@/shared/data/types/mcpServer';

import type { McpAppLaunch, McpAppChannel, McpAppView, McpAppHostContext } from '../mcpApp';
import type { McpResourceReference } from '../mcpContent';
import type { McpElicitationResponse, McpPendingElicitation } from '../mcpInteraction';

export type McpConnectionConfig = {
  origin?: 'remote';
  endpointUrl: string;
  headers?: Record<string, string>;
  oauth?: RemoteMcpServer['oauth'];
};

export type McpToolSummary = {
  description?: string;
  name: string;
};

/** Initialization metadata, used to name a server before its first save. */
export type McpServerInfo = {
  name: string;
  title?: string;
  version: string;
};

/** Negotiated wire version and supported primitives, separate from the server app version. */
export type McpProtocolInfo = {
  version: string;
  tools: boolean;
  resources: boolean;
  prompts: boolean;
};

export type McpServerRuntimeSummary = {
  protocol?: McpProtocolInfo;
  lastConnectedAt?: number;
  lastError?: string;
  serverName?: string;
  serverTitle?: string;
  serverVersion?: string;
  state: 'connected' | 'connecting' | 'disabled' | 'error';
  toolCount?: number;
};

export type McpOAuthStartInput = {
  serverId?: string;
  name: string;
  endpointUrl: string;
  headers?: Record<string, string>;
  /** Pre-registered public client ID or a hosted Client ID Metadata Document URL. */
  clientId?: string;
};

export type McpOAuthAttempt = {
  attemptId: string;
  authorizationUrl: string;
  redirectUrl: string;
};

export type McpAuthorizationErrorCode =
  | 'configuration'
  | 'unavailable'
  | 'cancelled'
  | 'network'
  | 'reauthorize'
  | 'invalid_response';

export type McpAuthorizationStage =
  | 'configuration'
  | 'probe'
  | 'discovery'
  | 'metadata'
  | 'registration'
  | 'callback'
  | 'token_exchange'
  | 'token_refresh';

type McpAuthorizationReason =
  | 'authorization_header_conflict'
  | 'callback_error'
  | 'https_required'
  | 'invalid_callback'
  | 'invalid_client'
  | 'invalid_client_metadata'
  | 'invalid_grant'
  | 'redirect_uri_rejected'
  | 'invalid_request'
  | 'invalid_scope'
  | 'invalid_url'
  | 'issuer_mismatch'
  | 'metadata_missing'
  | 'missing_code'
  | 'pkce_unsupported'
  | 'registration_unsupported'
  | 'resource_mismatch'
  | 'server_error'
  | 'temporarily_unavailable'
  | 'timeout'
  | 'unauthorized_client'
  | 'unsupported_auth_method'
  | 'unsupported_response_type';

type McpAuthorizationErrorOptions = {
  stage?: McpAuthorizationStage;
  reason?: McpAuthorizationReason;
  statusCode?: number;
};

export class McpAuthorizationError extends Error {
  readonly stage?: McpAuthorizationStage;
  readonly reason?: McpAuthorizationReason;
  readonly statusCode?: number;

  constructor(
    readonly code: McpAuthorizationErrorCode,
    options?: McpAuthorizationErrorOptions,
  ) {
    super(`MCP authorization: ${code}`);
    this.name = 'McpAuthorizationError';
    this.stage = options?.stage;
    this.reason = options?.reason;
    this.statusCode = options?.statusCode;
    this.stack = undefined;
  }
}

export class McpLegacyFallbackError extends Error {
  readonly code = 'mcp_legacy_fallback_failed';

  constructor(
    readonly negotiationError: unknown,
    legacyError: unknown,
  ) {
    super('MCP protocol negotiation and the legacy connection attempt both failed.', {
      cause: legacyError,
    });
    this.name = 'McpLegacyFallbackError';
    this.stack = undefined;
  }
}

/** The endpoint answered with a redirect to another origin, which credentials never follow. */
export class McpRedirectError extends Error {
  /** Redirect target without credentials, query, or fragment. */
  constructor(readonly location: string) {
    super('MCP endpoint redirected to another origin');
    this.name = 'McpRedirectError';
    this.stack = undefined;
  }
}

/**
 * Native UI capabilities. Ordinary configuration edits use the Data API;
 * consent, credentials, resource reads, and live Apps stay with the MCP owner.
 */
export interface McpModule {
  readResultResource(
    reference: McpResourceReference,
    signal?: AbortSignal,
  ): Promise<McpContentPreview>;
  openApp(input: McpAppLaunch, channel: McpAppChannel, signal: AbortSignal): Promise<McpAppView>;
  receiveAppMessage(id: string, message: string): void;
  updateAppContext(id: string, context: McpAppHostContext): void;
  closeApp(id: string): Promise<void>;
  /** Local metadata only; opening the composer never starts MCP discovery. */
  getCachedPrompts(): Promise<Readonly<Record<string, readonly McpPromptEntry[]>>>;
  subscribePromptCatalogs(listener: () => void): () => void;
  readPrompt(
    agentId: string,
    serverId: string,
    name: string,
    args: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<McpContentPreview>;
  getElicitations(): readonly McpPendingElicitation[];
  subscribeElicitations(listener: () => void): () => void;
  respondElicitation(id: string, response: McpElicitationResponse): void;
  beginOAuth(input: McpOAuthStartInput): Promise<McpOAuthAttempt>;
  completeOAuth(attemptId: string, callbackUrl: string): Promise<McpServer>;
  receiveOAuthCallback(callbackUrl: string): Promise<McpServer | undefined>;
  cancelOAuth(attemptId: string): void;
  disconnectOAuth(serverId: string): Promise<McpServer>;
  getRuntimeSummaries(
    servers: readonly McpServer[],
    options?: { force?: boolean },
  ): Promise<Record<string, McpServerRuntimeSummary>>;
  getServerInfo(config: McpConnectionConfig): Promise<McpServerInfo>;
  listTools(serverId: string, options?: { force?: boolean }): Promise<McpToolSummary[]>;
}

export type McpContentEntry = {
  kind: 'resource' | 'prompt';
  /** Resource URI or prompt name, interpreted only by its server. */
  key: string;
  title: string;
  description?: string;
  arguments: { name: string; description?: string; required: boolean }[];
};
export type McpPromptEntry = McpContentEntry & { kind: 'prompt' };
export type McpContentPreview = {
  serverName: string;
  title: string;
  text: string;
  files: { data: string; mimeType: string; name: string }[];
};
