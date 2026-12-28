import {
  type CompatibleProvider,
  type CompatibleProviderSettings,
  createCompatibleProvider,
} from '../createCompatibleProvider';
import { MinimaxImageModel } from './MinimaxImageModel';

export const MINIMAX_PROVIDER_NAME = 'minimax' as const;

export type MinimaxProviderSettings = CompatibleProviderSettings;
export type MinimaxProvider = CompatibleProvider;

export function createMinimaxProvider(settings: MinimaxProviderSettings = {}): MinimaxProvider {
  return createCompatibleProvider(settings, {
    name: MINIMAX_PROVIDER_NAME,
    baseURL: 'https://api.minimax.io/v1',
    environmentVariableName: 'MINIMAX_API_KEY',
    description: 'MiniMax',
    imageModel: MinimaxImageModel,
  });
}
