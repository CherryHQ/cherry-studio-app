import { useToast } from '@cherrystudio/ui/components';
import { useCallback } from 'react';

import { answerLabels } from '@/frontend/components/Message/interactive/text';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';
import { readableFilename } from '@/shared/data/types/file';

import { type ConversationRef, useConversationSource } from '../conversation';
import { shareTextFile } from '../fileExport';
import { conversationToMarkdown, ConversationExportError } from './conversationMarkdown';

export function useExportConversation(ref: ConversationRef) {
  const source = useConversationSource();
  const readTranscript = ref.source.kind === 'local' ? source.catalog.readTranscript : undefined;
  const { t, format } = useI18n();
  const { toast } = useToast();
  const { isRunning: isExporting, run } = useAsyncAction({
    resetKey: `${ref.source.kind}:${ref.sessionId}`,
  });
  const exportConversation = useCallback(async () => {
    if (!readTranscript) return;
    const outcome = await run(async ({ signal }) => {
      await shareTextFile(async () => {
        const snapshot = await readTranscript(ref, signal);
        signal.throwIfAborted();
        const title = snapshot.title?.trim() || t('chat.share.documentTitle');
        return {
          filename: readableFilename(title, { extension: 'md', fallback: 'conversation' }),
          mediaType: 'text/markdown',
          text: conversationToMarkdown(
            snapshot,
            {
              title,
              user: t('chat.share.user'),
              assistant: t('chat.share.assistant'),
              reasoning: t('session.export.reasoning'),
              response: t('session.export.response'),
              file: t('chat.share.file'),
              sources: t('documentExport.content.sources'),
              status: t('chat.share.status'),
              messageStatuses: {
                pending: t('chat.share.unsettled'),
                streaming: t('chat.share.unsettled'),
                success: t('chat.share.completed'),
                error: t('chat.share.error'),
                cancelled: t('chat.share.cancelled'),
                interrupted: t('chat.share.interrupted'),
              },
            },
            {
              sessionId: ref.sessionId,
              labels: answerLabels(t, format),
            },
          ),
        };
      }, signal);
    });
    if (outcome.status === 'failed') {
      const error = outcome.error;
      toast.show({
        label:
          error instanceof ConversationExportError
            ? error.code === 'empty'
              ? t('session.export.empty')
              : t('session.export.unsettled')
            : t('session.export.failed'),
        variant: 'danger',
      });
    }
  }, [readTranscript, ref, run, t, toast, format]);
  return { exportConversation, isExporting, canExport: Boolean(readTranscript) };
}
