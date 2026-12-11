import { useEffect, useRef } from 'react';

import { useComposerActions } from '../context/ComposerProvider';
import {
  type ComposerAttachmentDraft,
  type ComposerAttachmentReady,
  isComposerAttachmentReady,
} from '../utils/composerAttachments';

/** Applies route handoffs inside the mounted provider, preserving its live draft. */
export function useComposerHandoffAppend(
  token: string,
  handoff:
    | {
        draft: string;
        attachments: readonly ComposerAttachmentDraft[];
        preserveReadyAttachments?: boolean;
      }
    | undefined,
  onApplied: (token: string) => void,
) {
  const { addAttachments, editDraft, getState, restoreAttachments } = useComposerActions();
  const appliedToken = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (appliedToken.current === token) return;
    // Guard before dispatching: effects may replay before the parent's acknowledgement commits.
    appliedToken.current = token;
    if (handoff) {
      const { draft } = getState();
      editDraft([draft, handoff.draft].filter(Boolean).join('\n'));
      if (handoff.preserveReadyAttachments) {
        const readyAttachments: ComposerAttachmentReady[] = [];
        const pendingAttachments: ComposerAttachmentDraft[] = [];
        for (const attachment of handoff.attachments) {
          if (isComposerAttachmentReady(attachment)) readyAttachments.push(attachment);
          else pendingAttachments.push(attachment);
        }
        if (readyAttachments.length > 0) restoreAttachments(readyAttachments);
        if (pendingAttachments.length > 0) addAttachments(pendingAttachments);
      } else {
        addAttachments([...handoff.attachments]);
      }
    }
    onApplied(token);
  }, [addAttachments, editDraft, getState, handoff, onApplied, restoreAttachments, token]);
}
