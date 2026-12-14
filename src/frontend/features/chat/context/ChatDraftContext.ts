import { createContext } from 'react';

// The native editor can remain mounted beneath a reader or interaction dock.
export const ChatDraftAvailableContext = createContext(false);
