import { createContext, type PropsWithChildren, useContext, useMemo, useState } from 'react';

import type { ConversationMessage } from '@/frontend/appShell/conversation';
import type { QuoteFields } from '@/shared/contracts/agent';

export type ChatEditingTarget = {
  /** The settled user message being edited; it stays in the tree as an unselected branch on resend. */
  messageId: string;
  /** Current question with quote links, even when starting from an older revision. */
  initialText: string;
  quoteFields?: QuoteFields;
  /** Selected historical text with its own quote links, loaded only on explicit restore. */
  restoredText?: string;
  /** Original stored files remain attached to the edited question. */
  attachmentCount?: number;
  /** Bound to the current question and its original concurrency snapshot. */
  saveQuestionEdit?: ConversationMessage['actions']['saveQuestionEdit'];
  /** Whether the source supports branching "Save & Resend" (defaults to true). */
  canSaveAndResend?: boolean;
};

type ChatEditingContextValue = {
  editing: ChatEditingTarget | null;
  /** Opens the composer as an editing session over the transcript; the draft becomes the question. */
  beginEdit: (target: ChatEditingTarget) => void;
  /** Ends the editing session without sending; the composer restores its own draft. */
  endEdit: () => void;
};

const ChatEditingContext = createContext<ChatEditingContextValue>({
  editing: null,
  beginEdit: () => {},
  endEdit: () => {},
});

/**
 * The edit action on a sent question and the composer sit in different subtrees
 * (transcript vs dock); this carries the editing session between them.
 */
export function ChatEditingProvider({ children }: PropsWithChildren) {
  const [editing, setEditing] = useState<ChatEditingTarget | null>(null);
  const value = useMemo(
    () => ({
      editing,
      beginEdit: (target: ChatEditingTarget) =>
        setEditing((current) =>
          current?.messageId === target.messageId && target.restoredText === undefined
            ? current
            : target,
        ),
      endEdit: () => setEditing(null),
    }),
    [editing],
  );
  return <ChatEditingContext value={value}>{children}</ChatEditingContext>;
}

export function useChatEditing(): ChatEditingContextValue {
  return useContext(ChatEditingContext);
}
