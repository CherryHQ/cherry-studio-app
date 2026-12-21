import type { DesktopAgentMethod } from '@/backend/services/desktopConnections/DesktopSession';

export class RemoteAgentError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
    readonly detail?: string,
    readonly method?: DesktopAgentMethod,
    readonly retryAfterMs?: number,
  ) {
    super(code);
    this.name = 'RemoteAgentError';
  }
}
