import { useMemo } from 'react';

import { getChatInputReasoningEffortsForModel } from '@/frontend/components/Composer/utils/chatInputReasoning';
import type { Model } from '@/shared/data/types/model';

/**
 * Normalized effort levels supported by the model actually selected for this
 * chat. The caller owns model resolution because an assistant can override the
 * global default.
 */
export function useChatInputReasoningEfforts(model: Model | null | undefined) {
  return useMemo(() => getChatInputReasoningEffortsForModel(model), [model]);
}
