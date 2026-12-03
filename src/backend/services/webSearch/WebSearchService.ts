import { BaseService, DependsOn, Injectable } from '@/backend/core/lifecycle';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type {
  WebSearchCapability,
  WebSearchProvider,
  WebSearchProviderOverride,
  WebSearchCheckProviderRequest,
  WebSearchCheckProviderResponse,
  WebSearchExecutionConfig,
  WebSearchFetchUrlsRequest,
  WebSearchResponse,
  WebSearchSearchKeywordsRequest,
} from '@/shared/data/types/webSearch';

import { postProcessWebSearchResponse } from './postProcessing';
import type { WebSearchProviderDriver } from './providers/factory';
import { createWebSearchProvider } from './providers/factory';
import { getProviderForCapability, getRuntimeConfig } from './utils/config';
import { toWebSearchFailure } from './utils/errors';
import { normalizeWebSearchKeywords, normalizeWebSearchUrls } from './utils/input';
import {
  ApiKeyRotationState,
  assertProviderReady,
  isSameWebSearchServiceIdentity,
  resolveWebSearchServiceIdentity,
  type WebSearchServiceIdentity,
} from './utils/provider';
import { WebSearchConfigError } from './WebSearchConfigError';

export type { WebSearchServiceIdentity } from './utils/provider';

const logger = loggerService.withContext('WebSearchService');

export type WebSearchCallOptions = RequestInit & {
  expectedServiceIdentity?: WebSearchServiceIdentity;
};

export class WebSearchServiceDriftError extends Error {
  constructor() {
    super('Tool settings changed since it was offered. Start a new turn to retry.');
    this.name = 'WebSearchServiceDriftError';
  }
}

type RunCapabilityRequest = {
  providerId?: WebSearchProvider['id'];
  capability: WebSearchCapability;
  inputs: string[];
  /** Unsaved provider settings under check. */
  override?: WebSearchProviderOverride;
};

type PreparedWebSearchContext = {
  inputs: string[];
  runtimeConfig: WebSearchExecutionConfig;
  provider: WebSearchProvider;
  providerDriver: WebSearchProviderDriver;
  capability: WebSearchCapability;
};

@Injectable('WebSearchService')
@DependsOn(['PreferenceService'])
export class WebSearchService extends BaseService {
  private readonly apiKeyRotationState = new ApiKeyRotationState();

  constructor(private readonly preferenceService: PreferenceService) {
    super();
  }

  protected override onStop(): void {
    this.apiKeyRotationState.clear();
  }

  /** Whether the selected external service can be offered without changing providers. */
  async isConfigured(capability: WebSearchCapability): Promise<boolean> {
    try {
      const provider = await getProviderForCapability(
        undefined,
        capability,
        this.preferenceService,
      );
      const driver = createWebSearchProvider(provider, this.apiKeyRotationState);
      if (!driver[capability]) return false;
      driver.validateConfiguration(capability);
      return true;
    } catch (error) {
      if (!(error instanceof WebSearchConfigError)) {
        logger.warn('Web search configuration lookup failed', { capability, error });
      }
      return false;
    }
  }

  async resolveServiceIdentity(
    capability: WebSearchCapability,
  ): Promise<WebSearchServiceIdentity | null> {
    try {
      const provider = await getProviderForCapability(
        undefined,
        capability,
        this.preferenceService,
      );
      return resolveWebSearchServiceIdentity(provider, capability);
    } catch {
      return null;
    }
  }

  private async prepareContext(request: RunCapabilityRequest): Promise<PreparedWebSearchContext> {
    const [provider, runtimeConfig] = await Promise.all([
      getProviderForCapability(
        request.providerId,
        request.capability,
        this.preferenceService,
        request.override,
      ),
      getRuntimeConfig(this.preferenceService),
    ]);

    const providerDriver = createWebSearchProvider(provider, this.apiKeyRotationState);

    return {
      inputs: request.inputs,
      runtimeConfig,
      provider,
      providerDriver,
      capability: request.capability,
    };
  }

  private async executeCapability(
    context: PreparedWebSearchContext,
    httpOptions?: RequestInit,
  ): Promise<PromiseSettledResult<WebSearchResponse>[]> {
    const capabilityRunner = context.providerDriver[context.capability];

    if (!capabilityRunner) {
      throw new WebSearchConfigError(
        'capability_unsupported',
        `Web search provider ${context.provider.id} does not implement capability ${context.capability}`,
      );
    }

    return Promise.allSettled(
      context.inputs.map(async (input) => {
        // Rejects per input, so a missing key or host reads like any other failed lookup.
        assertProviderReady(context.provider, context.capability);
        return capabilityRunner.call(
          context.providerDriver,
          input,
          context.runtimeConfig,
          httpOptions,
        );
      }),
    );
  }

  private async buildFinalResponse(
    context: PreparedWebSearchContext,
    searchResults: PromiseSettledResult<WebSearchResponse>[],
    httpOptions?: RequestInit,
  ): Promise<WebSearchResponse> {
    httpOptions?.signal?.throwIfAborted();
    const failures = searchResults.flatMap((item, index) =>
      item.status === 'rejected' ? [toWebSearchFailure(context.inputs[index], item.reason)] : [],
    );
    failures.forEach((failure) => {
      logger.warn('Web search input failed', {
        providerId: context.provider.id,
        capability: context.capability,
        ...failure,
      });
    });

    const successfulSearches = searchResults.filter(
      (item): item is PromiseFulfilledResult<WebSearchResponse> => item.status === 'fulfilled',
    );

    const mergedResponse: WebSearchResponse = {
      query: context.inputs.join(' | '),
      providerId: context.provider.id,
      capability: context.capability,
      inputs: context.inputs,
      results: successfulSearches.flatMap((item) => item.value.results),
      ...(failures.length > 0 ? { failures } : {}),
    };

    const postProcessed = await postProcessWebSearchResponse(mergedResponse, context.runtimeConfig);
    httpOptions?.signal?.throwIfAborted();
    return postProcessed.response;
  }

  private async runCapability(
    request: RunCapabilityRequest,
    options?: WebSearchCallOptions,
  ): Promise<WebSearchResponse> {
    const { expectedServiceIdentity, ...requestInit } = options ?? {};
    const context = await this.prepareContext(request);
    requestInit.signal?.throwIfAborted();
    if (expectedServiceIdentity) {
      let actual: WebSearchServiceIdentity;
      try {
        actual = resolveWebSearchServiceIdentity(context.provider, context.capability);
      } catch (error) {
        if (error instanceof WebSearchConfigError) throw new WebSearchServiceDriftError();
        throw error;
      }
      if (!isSameWebSearchServiceIdentity(actual, expectedServiceIdentity)) {
        throw new WebSearchServiceDriftError();
      }
    }
    const searchResults = await this.executeCapability(context, options && requestInit);
    return this.buildFinalResponse(context, searchResults, requestInit);
  }

  async searchKeywords(
    request: WebSearchSearchKeywordsRequest,
    options?: WebSearchCallOptions,
  ): Promise<WebSearchResponse> {
    return this.runCapability(
      {
        providerId: request.providerId,
        capability: 'searchKeywords',
        inputs: normalizeWebSearchKeywords(request.keywords),
      },
      options,
    );
  }

  async fetchUrls(
    request: WebSearchFetchUrlsRequest,
    options?: WebSearchCallOptions,
  ): Promise<WebSearchResponse> {
    return this.runCapability(
      {
        providerId: request.providerId,
        capability: 'fetchUrls',
        inputs: normalizeWebSearchUrls(request.urls),
      },
      options,
    );
  }

  /** Runs one real lookup with the given settings, so a pass means the Agent's call would work. */
  async checkProvider(
    request: WebSearchCheckProviderRequest,
    httpOptions?: RequestInit,
  ): Promise<WebSearchCheckProviderResponse> {
    try {
      const context = await this.prepareContext({
        providerId: request.providerId,
        capability: request.capability,
        inputs: [request.capability === 'searchKeywords' ? 'test query' : 'https://example.com'],
        override: request.override,
      });
      const [result] = await this.executeCapability(context, httpOptions);
      if (result.status === 'rejected') throw result.reason;
      return { valid: true };
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}
