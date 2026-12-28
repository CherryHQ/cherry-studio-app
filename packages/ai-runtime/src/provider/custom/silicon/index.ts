import {
  type CompatibleProvider,
  type CompatibleProviderSettings,
  createCompatibleProvider,
} from '../createCompatibleProvider';
import { SiliconImageModel } from './SiliconImageModel';

export const SILICON_PROVIDER_NAME = 'silicon' as const;

export type SiliconProviderSettings = CompatibleProviderSettings;
export type SiliconProvider = CompatibleProvider;

export function createSiliconProvider(settings: SiliconProviderSettings = {}): SiliconProvider {
  return createCompatibleProvider(settings, {
    name: SILICON_PROVIDER_NAME,
    baseURL: 'https://api.siliconflow.cn/v1',
    environmentVariableName: 'SILICONFLOW_API_KEY',
    description: 'SiliconFlow',
    imageModel: SiliconImageModel,
  });
}
