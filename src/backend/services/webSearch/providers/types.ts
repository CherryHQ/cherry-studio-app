import type { WebSearchExecutionConfig, WebSearchResponse } from '@/shared/data/types/webSearch';

import type { BaseWebSearchProvider } from './base';

export type WebSearchProviderDriver = BaseWebSearchProvider & {
  searchKeywords?: (
    input: string,
    config: WebSearchExecutionConfig,
    httpOptions?: RequestInit,
  ) => Promise<WebSearchResponse>;
  fetchUrls?: (
    input: string,
    config: WebSearchExecutionConfig,
    httpOptions?: RequestInit,
  ) => Promise<WebSearchResponse>;
};
