import type { ComposerInputProps } from '@cherrystudio/ui/components';
import { createContext, use, useCallback, useSyncExternalStore } from 'react';

import type { QuoteFields } from '@/shared/contracts/agent';

import type { QuoteNavigationOutcome } from './useChatQuoteNavigation';
export type QuoteAttempt = { fields: QuoteFields; finish: (accepted: boolean) => void };
export type ChatQuoteActions = {
  clearQuote: () => void;
  /** Non-subscribing read of the current composer quote fields for event handlers. */
  getFields: () => QuoteFields;
  /** Puts a taken-back message's quote, or none, in the composer. */
  restoreQuote: (fields: QuoteFields) => void;
  openQuote: (input: {
    sourceMessageId: string;
    requestId: string;
  }) => Promise<QuoteNavigationOutcome>;
  previewQuote: NonNullable<ComposerInputProps['onLinkPress']>;
  capture: (draft: string) => QuoteAttempt;
};
export type QuoteState = { fields: QuoteFields; isBusy: boolean };
export const Actions = createContext<ChatQuoteActions | undefined>(undefined);
export const State = createContext<QuoteState>({ fields: {}, isBusy: false });
export const Highlight = createContext<ReturnType<typeof createQuoteHighlightStore> | undefined>(
  undefined,
);
const unsubscribeNothing = () => {};

export function createQuoteHighlightStore(initialMessageId?: string) {
  let highlightedId = initialMessageId;
  const listenersById = new Map<string, Set<() => void>>();
  return {
    isHighlighted: (messageId: string) => highlightedId === messageId,
    set(nextId: string | undefined) {
      if (highlightedId === nextId) return;
      const previousId = highlightedId;
      highlightedId = nextId;
      if (previousId !== undefined)
        listenersById.get(previousId)?.forEach((listener) => listener());
      if (nextId !== undefined) listenersById.get(nextId)?.forEach((listener) => listener());
    },
    subscribe(messageId: string, listener: () => void) {
      let listeners = listenersById.get(messageId);
      if (!listeners) {
        listeners = new Set();
        listenersById.set(messageId, listeners);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) listenersById.delete(messageId);
      };
    },
  };
}

export function useChatQuoteActions() {
  return use(Actions);
}
export function useChatQuoteState() {
  return use(State);
}
export function useIsChatQuoteHighlighted(messageId: string) {
  const store = use(Highlight);
  const subscribe = useCallback(
    (listener: () => void) => store?.subscribe(messageId, listener) ?? unsubscribeNothing,
    [messageId, store],
  );
  const getSnapshot = useCallback(
    () => store?.isHighlighted(messageId) ?? false,
    [messageId, store],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
