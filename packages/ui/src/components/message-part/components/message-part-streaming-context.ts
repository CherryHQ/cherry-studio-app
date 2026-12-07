import { createContext } from 'react';

/** Shares active streaming state from disclosure groups to nested preview bodies. */
export const MessagePartStreamingContext = createContext<boolean | null>(null);
