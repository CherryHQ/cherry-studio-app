import { AnchoredInfoPopover, type InfoPopoverAnchor } from '@cherrystudio/ui/components';
import { type PropsWithChildren, useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v7 as uuidv7 } from 'uuid';

import { useComposerEvents, useComposerMeta } from '@/frontend/components/Composer';
import type { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import { MessageSelectionActionProvider } from '@/frontend/components/Message';
import { useNextFrame } from '@/frontend/hooks/useNextFrame';
import { stripInternalCitationTokens } from '@/frontend/utils/messageCitations';
import type { MessageQuote, QuoteFields } from '@/shared/contracts/agent';

import {
  Actions,
  Highlight,
  type ChatQuoteActions,
  createQuoteHighlightStore,
  type QuoteAttempt,
  type QuoteState,
} from './ChatQuoteContext';
import { createQuoteMentionLabel, readQuoteMentions } from './quoteMentions';

/** Quotes text selected in an answer into this composer session's next message. */
export function ChatQuoteProvider({
  children,
  sessionId,
  store: quoteState,
  enabled,
  authorName,
  openQuote,
  highlight,
}: PropsWithChildren<{
  sessionId?: string;
  store: Pick<ReturnType<typeof createComposerValue<QuoteState>>, 'get' | 'set'>;
  enabled: boolean;
  authorName?: string;
  openQuote: ChatQuoteActions['openQuote'];
  highlight?: string;
}>) {
  const { t } = useTranslation();
  const { inputRef } = useComposerMeta();
  const [highlightStore] = useState(() => createQuoteHighlightStore(highlight));
  useLayoutEffect(() => {
    highlightStore.set(highlight);
  }, [highlight, highlightStore]);
  const update = quoteState.set;
  const getFields = useCallback(() => quoteState.get().fields, [quoteState]);
  const [preview, setPreview] = useState<{
    anchor: InfoPopoverAnchor;
    text: string;
    caption: string;
  }>();
  const { schedule: scheduleFocusFrame } = useNextFrame();
  useComposerEvents({ onDraftEdit: () => setPreview(undefined) });
  const clearQuote = useCallback(() => {
    if (!quoteState.get().isBusy) {
      setPreview(undefined);
      update({ fields: {}, isBusy: false });
    }
  }, [quoteState, update]);
  const restoreQuote = useCallback(
    (fields: QuoteFields) => {
      if (!quoteState.get().isBusy)
        update({ fields: fields.quotes && fields.quoteAuthor ? fields : {}, isBusy: false });
    },
    [quoteState, update],
  );
  const quoteSelection = useCallback(
    ({
      messageId,
      text,
      cardTarget,
      cardTitle,
    }: {
      messageId: string;
      text: string;
      cardTarget?: MessageQuote['cardTarget'];
      cardTitle?: string;
    }) => {
      if (quoteState.get().isBusy) return;
      const cleanedText = cardTarget ? text : stripInternalCitationTokens(text);
      if (!cleanedText.trim()) return;
      const quote: MessageQuote = {
        id: uuidv7(),
        sourceMessageId: messageId,
        text: cleanedText,
        ...(cardTarget ? { cardTarget } : {}),
      };
      update({
        fields: {
          quotes: [...(quoteState.get().fields.quotes ?? []), quote],
          quoteAuthor: { role: 'assistant', ...(authorName ? { name: authorName } : {}) },
        },
        isBusy: false,
      });
      // The native selection menu dismisses after this callback; focus once it has gone.
      scheduleFocusFrame(() => {
        if (!quoteState.get().isBusy) {
          inputRef.current?.focus();
          inputRef.current?.insertLink(
            createQuoteMentionLabel(cardTitle || quote.text),
            `quote://${quote.id}`,
          );
          inputRef.current?.insertText(' ');
        }
      });
    },
    [authorName, inputRef, quoteState, scheduleFocusFrame, update],
  );
  const capture = useCallback(
    (draft: string): QuoteAttempt => {
      if (quoteState.get().isBusy) throw new Error('Quote admission is already pending.');
      const previousFields = quoteState.get().fields;
      const { quotes } = readQuoteMentions(draft, previousFields.quotes);
      const fields: QuoteFields = quotes.length
        ? { quotes, quoteAuthor: previousFields.quoteAuthor }
        : {};
      setPreview(undefined);
      update({ ...quoteState.get(), isBusy: true });
      let finished = false;
      return {
        fields,
        finish(accepted) {
          if (finished) return;
          finished = true;
          update({ fields: accepted ? {} : previousFields, isBusy: false });
        },
      };
    },
    [quoteState, update],
  );
  const previewQuote = useCallback<ChatQuoteActions['previewQuote']>(
    ({ url, ...anchor }) => {
      if (quoteState.get().isBusy || !url.startsWith('quote://')) return;
      const quote = quoteState
        .get()
        .fields.quotes?.find((item) => item.id === url.slice('quote://'.length));
      if (quote)
        setPreview({
          anchor,
          text: quote.text,
          caption: quoteState.get().fields.quoteAuthor?.name ?? t('chat.quote.assistant'),
        });
    },
    [quoteState, t],
  );
  const actions = useMemo(
    () => ({ clearQuote, getFields, restoreQuote, capture, openQuote, previewQuote }),
    [clearQuote, getFields, restoreQuote, capture, openQuote, previewQuote],
  );
  const selectionAction = useMemo(
    () =>
      enabled && sessionId ? { label: t('chat.quote.action'), onPress: quoteSelection } : undefined,
    [enabled, quoteSelection, sessionId, t],
  );
  return (
    <Actions value={actions}>
      <Highlight value={highlightStore}>
        <MessageSelectionActionProvider action={selectionAction}>
          {children}
          <AnchoredInfoPopover
            anchor={preview?.anchor}
            caption={preview?.caption}
            text={preview?.text ?? ''}
            onClose={() => setPreview(undefined)}
            testID="chat-quote-preview"
          />
        </MessageSelectionActionProvider>
      </Highlight>
    </Actions>
  );
}
