import {
  type CompatibleProvider,
  type CompatibleProviderSettings,
  createCompatibleProvider,
} from '../createCompatibleProvider';

export const MOONSHOT_PROVIDER_NAME = 'moonshot' as const;

export type MoonshotProviderSettings = CompatibleProviderSettings;
export type MoonshotProvider = CompatibleProvider;

export function createMoonshotProvider(settings: MoonshotProviderSettings = {}): MoonshotProvider {
  return createCompatibleProvider(settings, {
    name: MOONSHOT_PROVIDER_NAME,
    baseURL: 'https://api.moonshot.cn/v1',
    environmentVariableName: 'MOONSHOT_API_KEY',
    description: 'Moonshot',
  });
}
