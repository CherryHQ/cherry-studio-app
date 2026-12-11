import {
  listModels as listPortableModels,
  type ModelListContext as PortableModelListContext,
  type ModelListResult,
} from '@cherrystudio/ai-runtime/provider';

import { defaultAppHeaders } from '@/backend/utils/defaultAppHeaders';
import type { Provider } from '@/shared/data/types/provider';

export type ModelListContext = Omit<PortableModelListContext, 'appHeaders'>;

export function listModels(
  provider: Provider,
  context: ModelListContext,
  abortSignal?: AbortSignal,
  options?: { throwOnError?: boolean },
): Promise<ModelListResult> {
  return listPortableModels(
    provider,
    { ...context, appHeaders: defaultAppHeaders() },
    abortSignal,
    options,
  );
}
