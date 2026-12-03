import { useCallback, useLayoutEffect, useRef } from 'react';

import {
  useComposerActions,
  useComposerMeta,
} from '@/frontend/components/Composer/context/ComposerProvider';
import type { ComposerAttachmentDraft } from '@/frontend/components/Composer/utils/composerAttachments';
import { AgentProtocolError } from '@/shared/contracts/agent';

import { useChatEditing } from '../../../context/ChatEditingProvider';

/**
 * Owns the composer's edit-session draft: beginning an edit stashes the
 * interrupted draft and its attachments and loads the original question;
 * cancelling or accepting an edit restores both exactly once. If the question
 * disappears, the composer restores the attempted text as a regular draft.
 *
 * The hook lives in `ChatInput`, above the text/image presentation switch, so
 * the stash survives the composer changing presentations while editing.
 */
export function useChatEditDraft() {
  const { addAttachments, clearAttachments, getState, setAttachments, setDraft } =
    useComposerActions();
  const { inputRef, sessionKey } = useComposerMeta();
  const { editing, endEdit } = useChatEditing();
  const pendingEditSend = useRef<symbol | undefined>(undefined);
  const stash = useRef<
    | {
        draft: string;
        attachments: readonly ComposerAttachmentDraft[];
        restore: () => void;
      }
    | undefined
  >(undefined);

  const loadedMessageId = useRef<string | undefined>(undefined);
  const restoreStash = useCallback(() => {
    pendingEditSend.current = undefined;
    loadedMessageId.current = undefined;
    const saved = stash.current;
    stash.current = undefined;
    saved?.restore();
  }, []);
  // Restore into the originating buffer before any edit in the new session loads.
  useLayoutEffect(() => restoreStash, [restoreStash, sessionKey]);

  const editingMessageId = editing?.messageId;
  useLayoutEffect(() => {
    if (!editingMessageId) {
      loadedMessageId.current = undefined;
      pendingEditSend.current = undefined;
      return;
    }
    if (loadedMessageId.current === editingMessageId) return;
    // Switching questions replaces only the edit buffer, never the interrupted draft.
    if (!stash.current) {
      const { draft, attachments } = getState();
      stash.current = {
        draft,
        attachments,
        restore: () => {
          setDraft(draft);
          setAttachments([...attachments]);
        },
      };
    }
    pendingEditSend.current = undefined;
    loadedMessageId.current = editingMessageId;
    clearAttachments();
    setDraft(editing?.initialText ?? '');
    inputRef.current?.focus();
  }, [clearAttachments, editing, editingMessageId, getState, inputRef, setAttachments, setDraft]);

  const cancelEdit = useCallback(() => {
    restoreStash();
    endEdit();
  }, [endEdit, restoreStash]);

  const finishEdit = useCallback(() => {
    pendingEditSend.current = undefined;
    const saved = stash.current;
    stash.current = undefined;
    if (saved) {
      setDraft((current) => [saved.draft, current].filter(Boolean).join('\n'));
      addAttachments([...saved.attachments]);
    }
    endEdit();
  }, [addAttachments, endEdit, setDraft]);

  const submitEdit = useCallback(
    async (text: string, isBusy: boolean, send: (messageId: string) => Promise<void>) => {
      if (!editing || loadedMessageId.current !== editing.messageId) return;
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
        if (error instanceof AgentProtocolError && error.view.code === 'MESSAGE_NOT_FOUND')
          finishEdit();
        else pendingEditSend.current = undefined;
        // ComposerSurface restores the exact submitted text and reports the rejection.
        throw error;
      }
      if (pendingEditSend.current === attempt) finishEdit();
    },
    [editing, finishEdit],
  );

  return { cancelEdit, editing, submitEdit };
}

export type ChatEditDraft = ReturnType<typeof useChatEditDraft>;
