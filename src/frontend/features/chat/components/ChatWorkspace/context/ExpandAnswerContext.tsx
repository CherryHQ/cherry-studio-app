import type { ExpandAnswerRequest } from '@cherrystudio/ui/components';
import { createContext, use } from 'react';

const ExpandAnswerContext = createContext<((request: ExpandAnswerRequest) => void) | null>(null);

export const ExpandAnswerContextProvider = ExpandAnswerContext.Provider;

/** Opens an answer over the whole screen; absent where nothing can host it. */
export function useExpandAnswer() {
  return use(ExpandAnswerContext);
}
