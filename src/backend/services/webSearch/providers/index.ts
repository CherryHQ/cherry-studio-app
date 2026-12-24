import type { WebSearchTransport } from '@cherrystudio/web-search';

import type { WebSearchProvider } from '@/shared/data/types/webSearch';

import type { ApiKeyRotationState } from '../utils/provider';
import { WEB_SEARCH_DRIVERS } from './registry';
import type { WebSearchProviderDriver } from './types';
export type { WebSearchProviderDriver } from './types';

export function createWebSearchProvider(
  provider: WebSearchProvider,
  apiKeyRotationState: ApiKeyRotationState,
  transport?: WebSearchTransport,
): WebSearchProviderDriver {
  return WEB_SEARCH_DRIVERS[provider.id](provider, apiKeyRotationState, transport);
}
