import { MessagePart } from '@cherrystudio/ui/components';
import type { ComponentProps } from 'react';

import { AiFailureMessage } from '@/frontend/components/AiFailure';
import { useI18n } from '@/frontend/i18n';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { useMessageFailureReport } from '../MessageFailureReportContext';

export function ErrorPart({
  messageId,
  part,
  renderTrigger,
}: {
  messageId?: string;
  renderTrigger?: ComponentProps<typeof AiFailureMessage>['renderTrigger'];
  part: Extract<CherryMessagePart, { type: 'data-error' }>;
}) {
  const { t } = useI18n();
  const report = useMessageFailureReport();
  const code = part.data.code;
  const local =
    code === 'MESSAGE_UNREADABLE'
      ? {
          message: t('chat.errorPart.unreadable.message'),
          title: t('chat.errorPart.unreadable.title'),
        }
      : code === 'PERSISTENCE_FAILED'
        ? {
            message: t('chat.errorPart.notSaved.message'),
            title: t('chat.errorPart.notSaved.title'),
          }
        : code === 'INTERRUPTED'
          ? {
              message: t('chat.errorPart.interrupted.message'),
              title: t('chat.errorPart.interrupted.title'),
            }
          : undefined;
  if (local) return renderTrigger ? renderTrigger(local) : <MessagePart.Error {...local} />;
  return (
    <AiFailureMessage
      data={part.data}
      renderTrigger={renderTrigger}
      onReport={report && messageId ? (destination) => report(messageId, destination) : undefined}
    />
  );
}
