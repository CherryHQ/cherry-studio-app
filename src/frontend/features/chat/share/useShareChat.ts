import { useToast } from '@cherrystudio/ui/components';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { ConversationReadError } from '@/frontend/appShell/conversation';
import { useDocumentExport } from '@/frontend/appShell/sharing';
import { answerLabels } from '@/frontend/components/Message/interactive/text';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { DocumentExportError } from '@/shared/contracts/documentExport';
import { APP_LANGUAGES } from '@/shared/utils/languages';

import type { ChatShareTarget } from './chatShareTarget';
import { ChatExportError, prepareChatExport } from './prepareChatExport';
import { toChatExportDocument, type ChatExportOptions } from './toChatExportDocument';

export function useShareChat(target: ChatShareTarget | undefined) {
  const { open } = useDocumentExport();
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const {
    isRunning: isSharing,
    run,
    cancel,
    getState,
  } = useAsyncAction<'preparing' | 'presenting'>({
    resetKey: target,
    cancelOnBackground: (kind) => kind === 'preparing',
  });

  const shareChat = useCallback(
    (messageIds: readonly string[]) => {
      if (!target) return;
      void (async () => {
        const outcome = await run(
          async ({ signal, setKind }) => {
            const data = await prepareChatExport(target, messageIds, signal);
            signal.throwIfAborted();
            const { messages } = data;
            const options: ChatExportOptions = {
              interactive:
                target.ref.source.kind === 'local'
                  ? {
                      sessionId: target.ref.sessionId,
                      labels: answerLabels(t, i18n.resolvedLanguage ?? i18n.language),
                    }
                  : undefined,
              title: data.title?.trim() || t('chat.share.documentTitle'),
              assistantAvatar: data.assistantAvatar,
              translations: target.translations,
              labels: {
                user: t('chat.share.user'),
                assistant: data.assistantName || t('chat.share.assistant'),
                sources: (count) => t('chat.sources.count', { count }),
                file: t('chat.share.file'),
                status: t('chat.share.status'),
                scheduledTask: (taskName) =>
                  taskName
                    ? t('chat.scheduledTaskMarker.named', { task: taskName })
                    : t('chat.scheduledTaskMarker.unnamed'),
                translation: (language) =>
                  t('chat.translation.result', {
                    language: APP_LANGUAGES.find(({ value }) => value === language)?.label,
                  }),
                messageStatuses: {
                  pending: t('chat.share.unsettled'),
                  streaming: t('chat.share.unsettled'),
                  success: t('chat.share.completed'),
                  error: t('chat.share.error'),
                  cancelled: t('chat.share.cancelled'),
                  interrupted: t('chat.share.interrupted'),
                },
              },
            };
            const document = toChatExportDocument(messages, options);
            setKind('presenting');
            return open({
              input: { kind: 'document', document },
              initialFormat: 'image',
              allowedFormats: ['image', 'html', 'markdown'],
            });
          },
          { kind: 'preparing' },
        );
        if (outcome.status === 'completed' && outcome.value === 'busy') {
          toast.show({ label: t('documentExport.errors.busy'), variant: 'danger' });
        } else if (outcome.status === 'failed') {
          const error = outcome.error;
          const label =
            error instanceof ChatExportError
              ? t(`chat.share.errors.${error.code}`)
              : error instanceof ConversationReadError && error.failure.code === 'not-found'
                ? t('chat.share.errors.missing')
                : error instanceof DocumentExportError && error.code === 'size-limit'
                  ? t('chat.share.tooLarge')
                  : t('chat.share.loadFailed');
          toast.show({ label, variant: 'danger' });
        }
      })();
    },
    [open, run, target, t, toast, i18n],
  );
  const cancelShare = useCallback(() => {
    const current = getState();
    if (current.status === 'running' && current.kind === 'preparing') {
      cancel();
    }
  }, [cancel, getState]);
  return { shareChat, isSharing, cancelShare };
}
