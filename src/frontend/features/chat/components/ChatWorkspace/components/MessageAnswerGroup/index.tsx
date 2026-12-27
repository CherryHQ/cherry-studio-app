import { AnswerCarousel } from '@cherrystudio/ui/components';
import { ContentStack, avatarMetrics } from '@cherrystudio/ui/layout';
import type { PropsWithChildren } from 'react';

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
}: PropsWithChildren<{ message: MessageListItem }>) {
  const [areCardsEnabled] = usePreference('chat.multi_model.cards_enabled');

  if (areCardsEnabled) {
    return (
      <>
        <MessageAnswerCards message={message} />
        <ContentStack gap="compact" size="fullWidth">
          {children}
        </ContentStack>
      </>
    );
  }

  return (
    <>
      <AnswerNavigation message={message} />
      <AssistantMessage message={message}>{children}</AssistantMessage>
    </>
  );
}

export function useAnswerNavigation(message: MessageListItem) {
  const { t, format } = useI18n();
  const { selectBranch } = useAssistantMessageActions();
  const preserveReadingPosition = useMessageListDisclosureToggle();
  const { models, names, siblings, pageLabel } = useAnswerGroup(message);
  if (!selectBranch) return undefined;
  const index = Math.max(
    0,
    siblings.findIndex((sibling) => sibling.id === message.id),
  );
  const model = models[index];

  const show = (targetIndex: number) => {
    const target = siblings[targetIndex];
    if (target) {
      // A taller answer must not pull the reader to the live edge.
      preserveReadingPosition();
      void selectBranch({ messageId: message.id, targetId: target.id });
    }
  };

  return {
    model,
    title: names[index],
    navigation: {
      pageLabel: pageLabel(index),
      countLabel: `${format.number(index + 1)} / ${format.number(siblings.length)}`,
      previousLabel: t('chat.branch.previous'),
      nextLabel: t('chat.branch.next'),
      onPrevious: index > 0 ? () => show(index - 1) : undefined,
      onNext: index < siblings.length - 1 ? () => show(index + 1) : undefined,
    },
  };
}

function AnswerNavigation({ message }: { message: MessageListItem }) {
  const answer = useAnswerNavigation(message);
  if (!answer) return null;
  const { model, title, navigation } = answer;
  return (
    <AnswerCarousel.Navigation
      title={title}
      avatar={
        model ? (
          <ModelAvatar model={model.model} provider={model.provider} size={avatarMetrics.author} />
        ) : null
      }
      {...navigation}
      testID="message-answer"
    />
  );
}
