import { createContext } from 'react';

// Only a writable conversation can accept a follow-up from an embedded card.
export const ChatContinuationContext = createContext<
  | {
      busy: boolean;
      send: (text: string) => Promise<void>;
    }
  | undefined
>(undefined);
