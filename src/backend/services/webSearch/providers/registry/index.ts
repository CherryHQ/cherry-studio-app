import type { WebSearchProviderModule, WebSearchTransport } from '@cherrystudio/web-search';
import { bocha } from '@cherrystudio/web-search/providers/bocha';
import { crawl4ai } from '@cherrystudio/web-search/providers/crawl4ai';
import { deepseek } from '@cherrystudio/web-search/providers/deepseek';
import { desearch } from '@cherrystudio/web-search/providers/desearch';
import { exa } from '@cherrystudio/web-search/providers/exa';
import { exaMcp } from '@cherrystudio/web-search/providers/exa-mcp';
import { firecrawl } from '@cherrystudio/web-search/providers/firecrawl';
import { jina } from '@cherrystudio/web-search/providers/jina';
import { parallel } from '@cherrystudio/web-search/providers/parallel';
import { querit } from '@cherrystudio/web-search/providers/querit';
import { searchapi } from '@cherrystudio/web-search/providers/searchapi';
import { searxng } from '@cherrystudio/web-search/providers/searxng';
import { serpkite } from '@cherrystudio/web-search/providers/serpkite';
import { serply } from '@cherrystudio/web-search/providers/serply';
import { stepfun } from '@cherrystudio/web-search/providers/stepfun';
import { tavily } from '@cherrystudio/web-search/providers/tavily';
import { yuanbao } from '@cherrystudio/web-search/providers/yuanbao';
import { zhipu } from '@cherrystudio/web-search/providers/zhipu';

import type { WebSearchProviderId, WebSearchProvider } from '@/shared/data/types/webSearch';

import type { ApiKeyRotationState } from '../../utils/provider';
import { FetchProvider } from '../fetch';
import { JinaProvider } from '../jina';
import { RemoteWebSearchProvider } from '../remote';
import type { WebSearchProviderDriver } from '../types';

type DriverFactory = (
  provider: WebSearchProvider,
  state: ApiKeyRotationState,
  transport?: WebSearchTransport,
) => WebSearchProviderDriver;

function remote(
  protocol: WebSearchProviderModule,
  Driver = RemoteWebSearchProvider,
): DriverFactory {
  return (provider, state, transport) => new Driver(provider, state, protocol, transport);
}

export const WEB_SEARCH_DRIVERS: Record<WebSearchProviderId, DriverFactory> = {
  zhipu: remote(zhipu),
  tavily: remote(tavily),
  searxng: remote(searxng),
  exa: remote(exa),
  'exa-mcp': remote(exaMcp),
  yuanbao: remote(yuanbao),
  bocha: remote(bocha),
  querit: remote(querit),
  deepseek: remote(deepseek),
  fetch: (provider, state) => new FetchProvider(provider, state),
  jina: remote(jina, JinaProvider),
  firecrawl: remote(firecrawl),
  crawl4ai: remote(crawl4ai),
  parallel: remote(parallel),
  serply: remote(serply),
  searchapi: remote(searchapi),
  desearch: remote(desearch),
  stepfun: remote(stepfun),
  serpkite: remote(serpkite),
};
