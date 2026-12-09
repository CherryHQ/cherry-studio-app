import { createContext } from 'react';

import type { CherryMessagePart } from '@/shared/data/types/message';

export const MessageWebSearchContext = createContext<readonly CherryMessagePart[] | undefined>(
  undefined,
);
