import { AnswerCarousel } from '@cherrystudio/ui/components';
import { ContentStack, avatarMetrics } from '@cherrystudio/ui/layout';
import type { PropsWithChildren, ReactNode } from 'react';

import { ModelAvatar } from '@/frontend/components/Avatar';
import {
  AssistantMessage,
  type MessageListItem,
  useMessageListDisclosureToggle,
} from '@/frontend/components/Message';
import { usePreference } from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';

import { useAssistantMessageActions } from '../../context/AssistantMessageActionsProvider';
import { MessageAnswerCards, useAnswerGroup } from '../MessageAnswerCards';

/** Selects the presentation while leaving answer selection and message content with their owners. */
export function MessageAnswerGroup({
  children,
  message,
  activity,
  wrapAnswer,
}: PropsWithChildren<{
  message: MessageListItem;
  activity?: ReactNode;
  wrapAnswer?: (body: ReactNode, preview?: boolean) => ReactNode;
}>) {
  const [areCardsEnabled] = usePreference('chat.multi_model.cards_enabled');

  if (areCardsEnabled) {
    return (
      <>
        <MessageAnswerCards message={message} wrapAnswer={wrapAnswer} />
        {activity}
        <ContentStack gap="compact" size="fullWidth">
          {children}
        </ContentStack>
      </>
    );
  }

  const answer = (
    <AssistantMessage message={message} activity={activity}>
      {children}
    </AssistantMessage>
  );
  return (
    <>
      <AnswerNavigation message={message} />
      {wrapAnswer ? wrapAnswer(answer) : answer}
    </>
  );
}

function AnswerNavigation({ message }: { message: MessageListItem }) {
  const { t, format } = useI18n();
  const { selectBranch } = useAssistantMessageActions();
  const preserveReadingPosition = useMessageListDisclosureToggle();
  const { models, names, siblings, pageLabel } = useAnswerGroup(message);
  const index = Math.max(
    0,
    siblings.findIndex((sibling) => sibling.id === message.id),
  );
  const model = models[index];

  const show = (targetIndex: number) => {
    const target = siblings[targetIndex];
    if (target && selectBranch) {
      // A taller answer must not pull the reader to the live edge.
      preserveReadingPosition();
      void selectBranch({ messageId: message.id, targetId: target.id });
    }
  };

  return (
    <AnswerCarousel.Navigation
      title={names[index]}
      avatar={
        model ? (
          <ModelAvatar model={model.model} provider={model.provider} size={avatarMetrics.author} />
        ) : null
      }
      pageLabel={pageLabel(index)}
      countLabel={`${format.number(index + 1)} / ${format.number(siblings.length)}`}
      previousLabel={t('chat.branch.previous')}
      nextLabel={t('chat.branch.next')}
      onPrevious={selectBranch && index > 0 ? () => show(index - 1) : undefined}
      onNext={selectBranch && index < siblings.length - 1 ? () => show(index + 1) : undefined}
      testID="message-answer"
    />
  );
}
