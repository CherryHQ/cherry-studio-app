import { FilePreview, type FilePreviewTransfer, AttachmentTray } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { FileEntryPreview } from '@/frontend/components/FileEntryPreview';

import type { ComposerAttachmentStore } from '../context/ComposerProvider';
import {
  type ComposerAttachmentDraft,
  createReadyAttachmentDraft,
} from '../utils/composerAttachments';

type ComposerAttachmentStripProps = {
  transfer?: (file: ComposerAttachmentDraft) => FilePreviewTransfer | undefined;
  attachments: readonly ComposerAttachmentDraft[];
  onAttachmentRemove: (attachmentId: string) => void;
  onAttachmentReplace?: ComposerAttachmentStore['replaceAttachment'];
};

/**
 * The row of pending attachments. Sources show import progress until they have
 * a managed file entry; ready files then delegate all presentation and opening
 * behavior to FileEntryPreview.
 */
export function ComposerAttachmentStrip({
  attachments,
  transfer,
  onAttachmentRemove,
  onAttachmentReplace,
}: ComposerAttachmentStripProps) {
  const { t } = useTranslation();
  return (
    <AttachmentTray>
      {attachments.map((attachment) => (
        <AttachmentTray.Item
          key={attachment.id}
          name={attachment.status === 'ready' ? attachment.name : undefined}
          removeLabel={t('common.remove')}
          onRemove={() => onAttachmentRemove(attachment.id)}
        >
          <AttachmentPreview
            attachment={attachment}
            transfer={transfer?.(attachment)}
            onReplace={onAttachmentReplace}
          />
        </AttachmentTray.Item>
      ))}
    </AttachmentTray>
  );
}

function AttachmentPreview({
  attachment,
  transfer,
  onReplace,
}: {
  attachment: ComposerAttachmentDraft;
  transfer?: FilePreviewTransfer;
  onReplace?: ComposerAttachmentStore['replaceAttachment'];
}) {
  const { t } = useTranslation();
  if (attachment.status === 'ready')
    return (
      <FileEntryPreview
        entryId={attachment.fileEntryId}
        variant="attachment"
        transfer={transfer}
        onImageReplace={
          onReplace
            ? (sourceId, file) =>
                onReplace(attachment.id, sourceId, createReadyAttachmentDraft(file, attachment.id))
            : undefined
        }
      />
    );
  if (!transfer) return <AttachmentTray.Pending name={attachment.name} />;
  return (
    <FilePreview
      file={null}
      metadata={{
        displayName: attachment.name,
        kind: attachment.kind,
        extensionLabel: attachment.name.includes('.')
          ? (attachment.name.split('.').at(-1)?.toUpperCase() ?? '')
          : '',
      }}
      variant="attachment"
      transfer={transfer}
      labels={{
        openWith: t('filePreview.openWith'),
        unavailable: t('filePreview.unavailable'),
      }}
      onPress={() => {}}
      onError={() => {}}
    />
  );
}
