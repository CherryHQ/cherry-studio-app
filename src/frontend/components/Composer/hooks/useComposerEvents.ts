import { useEffect, useEffectEvent } from 'react';

import { useComposerActions } from '../context/ComposerProvider';
import type { ComposerAttachmentDraft } from '../utils/composerAttachments';

/** Subscribes to editor-owned events without subscribing the consumer to editor state. */
export function useComposerEvents({
  onDraftEdit,
  onAttachmentsChange,
}: {
  onDraftEdit?: () => void;
  onAttachmentsChange?: (attachments: readonly ComposerAttachmentDraft[]) => void;
}) {
  const { subscribeDraftEdits, subscribeAttachmentChanges } = useComposerActions();
  const edit = useEffectEvent(() => onDraftEdit?.());
  const attachmentsChange = useEffectEvent((items: readonly ComposerAttachmentDraft[]) =>
    onAttachmentsChange?.(items),
  );
  const listensToEdits = Boolean(onDraftEdit);
  const listensToAttachments = Boolean(onAttachmentsChange);
  useEffect(() => {
    if (listensToEdits) return subscribeDraftEdits(() => edit());
  }, [listensToEdits, subscribeDraftEdits]);
  useEffect(() => {
    if (listensToAttachments)
      return subscribeAttachmentChanges?.((items) => attachmentsChange(items));
  }, [listensToAttachments, subscribeAttachmentChanges]);
}
