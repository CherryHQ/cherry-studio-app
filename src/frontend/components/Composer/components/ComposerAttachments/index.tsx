import { type FilePreviewTransfer, AttachmentTray } from '@cherrystudio/ui/components';

import { useComposerActions, useComposerAttachments } from '../../context/ComposerProvider';
import type { ComposerAttachmentDraft } from '../../utils/composerAttachments';
import { ComposerAttachmentStrip } from '../ComposerAttachmentStrip';

/** Staged entries stay owned by the draft while CherryUI presents the tray. */
export function ComposerAttachments({
  transfer,
}: { transfer?: (file: ComposerAttachmentDraft) => FilePreviewTransfer | undefined } = {}) {
  const attachments = useComposerAttachments();
  const { removeAttachment, replaceAttachment } = useComposerActions();

  // A collapsed row keeps its last frame mounted while it animates out. File
  // previews can keep that native frame visible after the composer state has
  // already cleared, so the empty attachment row must leave the tree entirely.
  if (attachments.length === 0) return null;

  return (
    <AttachmentTray.Group collapsible>
      <ComposerAttachmentStrip
        transfer={transfer}
        attachments={attachments}
        onAttachmentRemove={removeAttachment}
        onAttachmentReplace={replaceAttachment}
      />
    </AttachmentTray.Group>
  );
}
