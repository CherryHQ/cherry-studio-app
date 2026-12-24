import type { Translate } from '@/frontend/i18n';
import { AgentProtocolError } from '@/shared/contracts/agent';
import { FileAttachmentError, type FileAttachmentIssue } from '@/shared/contracts/fileAttachment';

export function getFileAttachmentIssue(error: unknown): FileAttachmentIssue | undefined {
  if (error instanceof FileAttachmentError) return error.issue;
  if (error instanceof AgentProtocolError) return error.view.attachmentIssue;
  return undefined;
}

/** Shared by every submit surface; diagnostic backend messages never become UI copy. */
export function fileAttachmentIssueDescription(issue: FileAttachmentIssue, t: Translate): string {
  const { code, limit } = issue;
  // Persisted attachment issues may omit a limit. Never invent one.
  const reason =
    code === 'count'
      ? limit === undefined
        ? t('chat.input.attachmentsRejected')
        : t('attachments.issue.count', { count: limit })
      : code === 'file-bytes'
        ? t('attachments.issue.file-bytes', {
            size: limit === undefined ? '' : `${Number((limit / (1024 * 1024)).toFixed(1))} MiB`,
          })
        : t(`attachments.issue.${code}`);
  return [issue.name, reason, t('attachments.draftKept')].filter(Boolean).join('\n\n');
}
