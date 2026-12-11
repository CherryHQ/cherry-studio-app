import type { EndpointType } from '@/shared/data/types/model';
import type { EndpointConfigs, Provider } from '@/shared/data/types/provider';
import { CHAT_ENDPOINT_TYPES } from '@/shared/utils/providerEndpoints';
import { isVertexProjectEndpoint } from '@/shared/utils/vertexAuth';

import {
  type CustomProviderTextEndpoint,
  getPrimaryEndpoint,
  hasConfiguredCustomProviderTextEndpoint,
  isValidEndpointBaseUrl,
  isCustomProviderTextEndpointType,
  normalizeCustomProviderDefaultEndpoint,
} from './providerApiServiceEndpointRules';

export class ProviderApiServiceSaveError extends Error {
  constructor(readonly code: 'invalid-base-url' | 'missing-text-endpoint') {
    super(code);
    this.name = 'ProviderApiServiceSaveError';
  }
}

export function buildProviderTextEndpointUpdates({
  defaultChatEndpoint,
  endpointUrls,
  provider,
}: {
  defaultChatEndpoint: EndpointType;
  endpointUrls: Partial<Record<EndpointType, string>>;
  provider: Provider;
}): {
  defaultChatEndpoint: CustomProviderTextEndpoint;
  endpointConfigs: EndpointConfigs;
} {
  const derivedDefault =
    isCustomProviderTextEndpointType(defaultChatEndpoint) &&
    isVertexProjectEndpoint(provider.authType, defaultChatEndpoint);
  if (!derivedDefault && !hasConfiguredCustomProviderTextEndpoint(endpointUrls)) {
    throw new ProviderApiServiceSaveError('missing-text-endpoint');
  }

  const endpointConfigs: EndpointConfigs = { ...provider.endpointConfigs };
  for (const endpointType of CHAT_ENDPOINT_TYPES) {
    const baseUrl = endpointUrls[endpointType]?.trim() ?? '';
    if (baseUrl && !isValidEndpointBaseUrl(baseUrl)) {
      throw new ProviderApiServiceSaveError('invalid-base-url');
    }

    if (baseUrl) {
      endpointConfigs[endpointType] = {
        ...endpointConfigs[endpointType],
        baseUrl,
      };
    } else {
      const endpointConfig = { ...endpointConfigs[endpointType] };
      delete endpointConfig.baseUrl;
      if (Object.keys(endpointConfig).length > 0) {
        endpointConfigs[endpointType] = endpointConfig;
      } else {
        delete endpointConfigs[endpointType];
      }
    }
  }

  return {
    defaultChatEndpoint: derivedDefault
      ? defaultChatEndpoint
      : normalizeCustomProviderDefaultEndpoint(endpointUrls, defaultChatEndpoint),
    endpointConfigs,
  };
}

export function buildProviderPrimaryBaseUrlUpdates({
  baseUrl,
  provider,
}: {
  baseUrl: string;
  provider: Provider;
}): { defaultChatEndpoint: EndpointType; endpointConfigs: EndpointConfigs } {
  const trimmedBaseUrl = baseUrl.trim();
  if (trimmedBaseUrl && !isValidEndpointBaseUrl(trimmedBaseUrl)) {
    throw new ProviderApiServiceSaveError('invalid-base-url');
  }

  const primaryEndpoint = getPrimaryEndpoint(provider);
  const endpointConfigs: EndpointConfigs = { ...provider.endpointConfigs };
  const primaryConfig = { ...endpointConfigs[primaryEndpoint] };

  if (trimmedBaseUrl) {
    endpointConfigs[primaryEndpoint] = { ...primaryConfig, baseUrl: trimmedBaseUrl };
  } else {
    delete primaryConfig.baseUrl;
    if (Object.keys(primaryConfig).length > 0) {
      endpointConfigs[primaryEndpoint] = primaryConfig;
    } else {
      delete endpointConfigs[primaryEndpoint];
    }
  }

  return {
    defaultChatEndpoint: primaryEndpoint,
    endpointConfigs,
  };
}
