import { useCallback, useEffectEvent, useLayoutEffect, useRef } from 'react';

import {
  useComposerActions,
  useComposerMeta,
} from '@/frontend/components/Composer/context/ComposerProvider';
import type { ComposerAttachmentDraft } from '@/frontend/components/Composer/utils/composerAttachments';
import { useApiClient } from '@/frontend/data';
import { AgentProtocolError, type QuoteFields } from '@/shared/contracts/agent';
import { DataApiError, ErrorCode } from '@/shared/data/api/errors';

import { useChatEditing } from '../../../context/ChatEditingProvider';
import { useChatQuoteActions } from '../../../quotes/ChatQuoteContext';
import { readQuoteMentions } from '../../../quotes/quoteMentions';

/**
 * Owns the composer's edit-session draft: beginning an edit stashes the
 * interrupted draft and its attachments and loads the original question;
 * cancelling or accepting an edit restores both exactly once. If the question
 * disappears, the composer restores the attempted text as a regular draft.
 *
 * The hook lives in `ChatInput`, above the text/image presentation switch, so
 * the stash survives the composer changing presentations while editing.
 */
export function useChatEditDraft(sessionId?: string, activeNodeId?: string | null) {
  const api = useApiClient();
  const quoteActions = useChatQuoteActions();
  const { addAttachments, clearAttachments, getState, setAttachments, setDraft } =
    useComposerActions();
  const { inputRef } = useComposerMeta();
  const { editing, endEdit } = useChatEditing();
  const pendingEditSend = useRef<symbol | undefined>(undefined);
  const stash = useRef<
    | { draft: string; attachments: readonly ComposerAttachmentDraft[]; quoteFields?: QuoteFields }
    | undefined
  >(undefined);

  const loaded = useRef<typeof editing>(null);
  const editingMessageId = editing?.messageId;
  useLayoutEffect(() => {
    if (!editing || loaded.current === editing) return;
    // Switching questions or restoring a revision never overwrites the interrupted draft.
    if (!stash.current) {
      const { draft, attachments } = getState();
      stash.current = { draft, attachments, quoteFields: quoteActions?.getFields() };
    }
    pendingEditSend.current = undefined;
    loaded.current = editing;
    clearAttachments();
    quoteActions?.restoreQuote(editing.quoteFields ?? {});
    setDraft(editing.restoredText ?? editing.initialText);
    inputRef.current?.focus();
  }, [clearAttachments, editing, getState, inputRef, quoteActions, setDraft]);

  // Edit mode belongs to the screen. On departure return its borrowed buffer to the conversation.
  const restoreStash = useCallback(() => {
    pendingEditSend.current = undefined;
    const saved = stash.current;
    if (!saved) return;
    stash.current = undefined;
    loaded.current = null;
    quoteActions?.restoreQuote(saved.quoteFields ?? {});
    setDraft(saved.draft);
    setAttachments([...saved.attachments]);
  }, [quoteActions, setAttachments, setDraft]);
  const releaseEdit = useEffectEvent(restoreStash);
  useLayoutEffect(() => () => releaseEdit(), []);

  const cancelEdit = useCallback(() => {
    restoreStash();
    endEdit();
  }, [endEdit, restoreStash]);

  // A changed leaf can leave an ancestor in place. Ask the selected path directly,
  // since a missing row in the displayed page says nothing about branch membership.
  useLayoutEffect(() => {
    if (!editingMessageId || !sessionId || activeNodeId === undefined) return;
    const controller = new AbortController();
    void api
      .get(`/agent-sessions/${sessionId}/messages`, {
        query: { aroundMessageId: editingMessageId, aroundMode: 'exact', limit: 1 },
        signal: controller.signal,
      })
      .catch((error: unknown) => {
        if (
          !controller.signal.aborted &&
          error instanceof DataApiError &&
          error.code === ErrorCode.NOT_FOUND
        )
          cancelEdit();
      });
    return () => controller.abort();
  }, [activeNodeId, api, cancelEdit, editingMessageId, sessionId]);

  const finishEdit = useCallback(
    (submitted?: string) => {
      pendingEditSend.current = undefined;
      const saved = stash.current;
      stash.current = undefined;
      if (saved) {
        loaded.current = null;
        const current = getState().draft;
        const remaining =
          submitted && current.startsWith(submitted) ? current.slice(submitted.length) : current;
        setDraft([saved.draft, remaining].filter(Boolean).join('\n'));
        const fields = quoteActions?.getFields();
        const extra = readQuoteMentions(remaining, fields?.quotes).quotes;
        quoteActions?.restoreQuote(
          extra.length
            ? {
                quotes: [...(saved.quoteFields?.quotes ?? []), ...extra],
                quoteAuthor: saved.quoteFields?.quoteAuthor ?? fields?.quoteAuthor,
              }
            : (saved.quoteFields ?? {}),
        );
        addAttachments([...saved.attachments]);
      }
      endEdit();
    },
    [addAttachments, endEdit, getState, quoteActions, setDraft],
  );

  const submitEdit = useCallback(
    async (
      text: string,
      isBusy: boolean,
      send: (messageId: string) => Promise<void>,
      options?: { saveOnly?: boolean },
    ) => {
      if (!editing || loaded.current !== editing) return;
      const trimmed = text.trim();
      if (isBusy || !trimmed || trimmed === editing.initialText.trim())
        throw new AgentProtocolError({
          code: isBusy ? 'SESSION_BUSY' : 'MESSAGE_CONFLICT',
          message: 'Question edit is unchanged or the Session is busy.',
          retryable: false,
        });

      const attempt = Symbol();
      pendingEditSend.current = attempt;
      try {
        await send(editing.messageId);
      } catch (error) {
        // A cancel or switch transfers the buffer away from this submission.
        if (pendingEditSend.current !== attempt) return;
        pendingEditSend.current = undefined;
        if (error instanceof AgentProtocolError && error.view.code === 'MESSAGE_NOT_FOUND')
          finishEdit();
        throw error;
      }
      // The normal send surface already consumed its draft. Save Only leaves it live until success.
      if (pendingEditSend.current === attempt) finishEdit(options?.saveOnly ? text : undefined);
    },
    [editing, finishEdit],
  );

  return { cancelEdit, editing, submitEdit };
}

export type ChatEditDraft = ReturnType<typeof useChatEditDraft>;
