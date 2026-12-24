import { OpenAICompatibleImageModel } from '@ai-sdk/openai-compatible';

import {
  type CompatibleProvider,
  type CompatibleProviderSettings,
  createCompatibleProvider,
} from '../createCompatibleProvider';

export const ZHIPU_PROVIDER_NAME = 'zhipu' as const;

export type ZhipuProviderSettings = CompatibleProviderSettings;
export type ZhipuProvider = CompatibleProvider;

export function createZhipuProvider(settings: ZhipuProviderSettings = {}): ZhipuProvider {
  return createCompatibleProvider(settings, {
    name: ZHIPU_PROVIDER_NAME,
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    environmentVariableName: 'ZHIPU_API_KEY',
    description: 'Zhipu',
    imageModel: OpenAICompatibleImageModel,
  });
}
