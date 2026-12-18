import {
  BackgroundPressExclusion,
  Button,
  EditedHistoryDisclosure,
  type EditedHistoryRevision,
  Typography,
  MessageAuthor,
  MessageActions,
  MessageBubble,
  MessageFooter,
  VersionStepper,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack, avatarMetrics } from '@cherrystudio/ui/layout';
import { memo, type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AgentAvatar, ModelAvatar } from '@/frontend/components/Avatar';
import {
  AssistantMessage,
  type MessageListItem,
  UserMessage,
  useMessageListDisclosureToggle,
} from '@/frontend/components/Message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { MessageQuoteHighlight } from '../../../quotes/MessageQuoteHighlight';
import { MessageQuotePreview } from '../../../quotes/MessageQuotePreview';
import { ChatShareSelectionRow } from '../../../share/ChatShareControls';
import { useIsChatShareSelecting } from '../../../share/chatShareSelection';
import {
  useAssistantMessageActions,
  useMessageActionsBusy,
} from '../context/AssistantMessageActionsProvider';
import { type ChatSubscriptionPrompt, useChatMessageRow } from '../context/ChatMessageRowContext';
import { MessageTranslationContent } from '../translation/MessageTranslation';
import { AssistantMessageToolbar } from './AssistantMessageToolbar';
import { MessageAnswerGroup } from './MessageAnswerGroup';
import { UserMessageToolbar } from './UserMessageToolbar';

export type AssistantMessagePresentation = Readonly<{
  avatar?: null | string;
  avatarUri?: null | string;
  emoji?: string;
  name: string;
}>;

type ChatMessageProps = {
  assistantPresentation: AssistantMessagePresentation;
  isMessageActionsEnabled: boolean;
  message: MessageListItem;
  shouldShowDisclaimer?: boolean;
  subscriptionPrompt?: ChatSubscriptionPrompt;
  shouldShowTimestamp: boolean;
  attachments?: ReactNode;
  accessories?: ReactNode;
  editingContext?: 'question' | 'continuation';
  startsEditingContinuation?: boolean;
  /** A stable renderer, called here so the row's memo boundary still holds. */
  renderUsage?: (message: MessageListItem) => ReactNode;
};

function AssistantMessageHeader({
  message,
  presentation,
}: {
  message: MessageListItem;
  presentation: AssistantMessagePresentation;
}) {
  const { t } = useTranslation();
  const isSelecting = useIsChatShareSelecting();
  // Several answers name their models on their own cards instead.
  const model = message.branch ? undefined : message.model;

  return (
    <MessageAuthor
      avatar={
        <AgentAvatar
          accessibilityLabel={presentation.name}
          avatar={presentation.avatar}
          emoji={presentation.emoji}
          name={presentation.name}
          size={avatarMetrics.author}
          uri={presentation.avatarUri}
          variant="list"
        />
      }
      isSelecting={isSelecting}
      name={presentation.name}
      testID="assistant-message-model"
      secondary={
        model
          ? {
              text: model.name,
              icon: <ModelAvatar model={model} size={avatarMetrics.attribution} />,
              accessibilityLabel: t('chat.message.answeredBy', {
                agent: presentation.name,
                model: model.name,
              }),
            }
          : undefined
      }
    />
  );
}

/**
 * An answer with its header and actions. Grouped answers use the preferred presentation;
 * a source that cannot switch answers shows only the selected one.
 */
function AssistantChatMessage({
  accessories,
  attachments,
  message,
  presentation,
  renderUsage,
  shouldShowDisclaimer = false,
  subscriptionPrompt,
}: {
  accessories: ReactNode;
  attachments: ReactNode;
  message: MessageListItem;
  presentation: AssistantMessagePresentation;
  renderUsage: ((message: MessageListItem) => ReactNode) | undefined;
  shouldShowDisclaimer?: boolean;
  subscriptionPrompt?: ChatSubscriptionPrompt;
}) {
  const { selectBranch } = useAssistantMessageActions();
  const isSelecting = useIsChatShareSelecting();
  const isGrouped = Boolean(message.branch && selectBranch && !isSelecting);
  const header = <AssistantMessageHeader message={message} presentation={presentation} />;
  const extras = (
    <>
      {attachments ? (
        <ContentStack gap="compact" size="fullWidth">
          {attachments}
        </ContentStack>
      ) : null}
      {accessories}
      <AssistantMessageFooter
        isSelecting={isSelecting}
        message={message}
        renderUsage={renderUsage}
        shouldShowDisclaimer={shouldShowDisclaimer}
        subscriptionPrompt={subscriptionPrompt}
      />
    </>
  );

  return (
    <ContentStack gap="control" size="fullWidth">
      {header}
      {isGrouped ? (
        <ContentStack gap="control" size="fullWidth" pointerEvents={isSelecting ? 'none' : 'auto'}>
          <MessageAnswerGroup message={message}>{extras}</MessageAnswerGroup>
        </ContentStack>
      ) : (
        <AssistantMessage message={message}>{extras}</AssistantMessage>
      )}
    </ContentStack>
  );
}

function AssistantMessageFooter({
  isSelecting,
  message,
  renderUsage,
  shouldShowDisclaimer,
  subscriptionPrompt,
}: {
  isSelecting: boolean;
  message: MessageListItem;
  renderUsage: ((message: MessageListItem) => ReactNode) | undefined;
  shouldShowDisclaimer: boolean;
  subscriptionPrompt?: ChatSubscriptionPrompt;
}) {
  const { t } = useTranslation();
  const { id, status } = message;
  const phase = status === 'pending' ? 'pending' : isSelecting ? 'hidden' : 'settled';

  return (
    <MessageFooter
      id={id}
      phase={phase}
      actions={<AssistantMessageToolbar message={message} />}
      usage={phase === 'settled' ? renderUsage?.(message) : null}
      disclaimer={shouldShowDisclaimer ? t('chat.input.disclaimer') : undefined}
      disclaimerTestID="assistant-message-disclaimer"
      notice={
        subscriptionPrompt && phase === 'settled' ? (
          <BackgroundPressExclusion>
            <Inline gap="compact" wrap testID="chat-subscription-prompt">
              <Typography.Caption>
                {t('chat.subscription.switchNotice', {
                  plan: subscriptionPrompt.planName || 'CherryAI',
                })}
              </Typography.Caption>
              <Button onPress={subscriptionPrompt.open} shape="pill" size="xs" variant="secondary">
                {t('cloud.subscription.useModel')}
              </Button>
            </Inline>
          </BackgroundPressExclusion>
        ) : null
      }
    >
      <MessageTranslationContent message={message} />
    </MessageFooter>
  );
}

/** The versions of an edited question, also available during generation. */
function UserQuestionBranch({ message }: { message: MessageListItem }) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.resolvedLanguage ?? i18n?.language;
  const { selectBranch } = useAssistantMessageActions();
  const preserveReadingPosition = useMessageListDisclosureToggle();
  const siblings = message.questionBranch?.siblings;
  if (!siblings || siblings.length < 2 || !selectBranch) return null;
  const index = Math.max(0, siblings.indexOf(message.id));

  const show = (targetId: string) => {
    preserveReadingPosition();
    void selectBranch({ messageId: message.id, targetId });
  };
  const previous = siblings[index - 1];
  const next = siblings[index + 1];
  return (
    <VersionStepper
      current={index + 1}
      total={siblings.length}
      previousLabel={t('chat.branch.previousQuestion')}
      nextLabel={t('chat.branch.nextQuestion')}
      countLabel={`${(index + 1).toLocaleString(locale)}/${siblings.length.toLocaleString(locale)}`}
      pageLabel={t('chat.branch.questionPage', { index: index + 1, total: siblings.length })}
      onPrevious={previous ? () => show(previous) : undefined}
      onNext={next ? () => show(next) : undefined}
      testID="question-version"
    />
  );
}

/** Quiet `Edited` cue beneath an in-place edited user message that reveals prior text revisions. */
function UserMessageEditHistory({
  editHistory,
  messageId,
  isMessageActionsEnabled,
}: {
  editHistory: NonNullable<MessageListItem['data']['editHistory']>;
  isMessageActionsEnabled: boolean;
  messageId: string;
}) {
  const { t } = useTranslation();
  const preserveReadingPosition = useMessageListDisclosureToggle();
  const [expanded, setExpanded] = useState(false);
  const { editQuestion } = useAssistantMessageActions();
  const { canRestoreQuestion } = useChatMessageRow(messageId);
  const busy = useMessageActionsBusy();
  const revisions = useMemo(() => {
    const items: EditedHistoryRevision[] = [];
    for (let index = editHistory.length - 1; index >= 0; index -= 1) {
      const { revision, text, editedAt } = editHistory[index]!;
      items.push({
        id: `${messageId}:edit:${revision}`,
        label:
          revision === 0
            ? t('chat.message.editHistoryOriginal')
            : t('chat.message.editHistoryRevision', { index: revision }),
        text,
        timestampLabel: formatMessageCreatedAt(new Date(editedAt).toISOString()),
        action:
          expanded && isMessageActionsEnabled && canRestoreQuestion && editQuestion ? (
            <Button
              disabled={busy}
              onPress={() => {
                preserveReadingPosition();
                setExpanded(false);
                editQuestion({ messageId, revision });
              }}
              size="xs"
              testID={`user-message-restore-${revision}`}
              variant="secondary"
            >
              {t('chat.message.editHistoryRestore')}
            </Button>
          ) : undefined,
      });
    }
    return items;
  }, [
    busy,
    canRestoreQuestion,
    editHistory,
    editQuestion,
    expanded,
    isMessageActionsEnabled,
    messageId,
    preserveReadingPosition,
    t,
  ]);

  return (
    <EditedHistoryDisclosure
      accessibilityHint={t('chat.message.editHistoryHint')}
      align="end"
      label={t('chat.message.edited')}
      expanded={expanded}
      onExpandedChange={(next) => {
        preserveReadingPosition();
        setExpanded(next);
      }}
      revisions={revisions}
      testID="user-message-edit-history"
      title={t('chat.message.editHistoryTitle')}
    />
  );
}

function UserMessageFooter({
  isMessageActionsEnabled,
  message,
}: {
  isMessageActionsEnabled: boolean;
  message: MessageListItem;
}) {
  const isSelecting = useIsChatShareSelecting();
  const { selectBranch } = useAssistantMessageActions();
  if (isSelecting) return null;
  const hasBranch = Boolean(selectBranch) && (message.questionBranch?.siblings.length ?? 0) >= 2;
  const showToolbar = isMessageActionsEnabled && message.status !== 'pending';
  if (!hasBranch && !showToolbar) return null;
  return (
    <MessageActions.User>
      {hasBranch ? <UserQuestionBranch message={message} /> : null}
      {showToolbar ? <UserMessageToolbar message={message} /> : null}
    </MessageActions.User>
  );
}

function formatMessageCreatedAt(createdAt: string | undefined): string | undefined {
  if (!createdAt) {
    return undefined;
  }

  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }

  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');

  return `${month}/${day} ${hour}:${minute}`;
}

export const ChatMessage = memo(function ChatMessage({
  assistantPresentation,
  isMessageActionsEnabled,
  message,
  shouldShowDisclaimer = false,
  subscriptionPrompt,
  shouldShowTimestamp,
  attachments,
  accessories,
  renderUsage,
  editingContext,
  startsEditingContinuation = false,
}: ChatMessageProps) {
  const { t } = useTranslation();
  const isSelecting = useIsChatShareSelecting();
  const quotePart = message.data.parts?.find(
    (part) => part.type === 'text' && readCherryMeta(part)?.quotes,
  );
  const quoteFields = quotePart?.type === 'text' ? readCherryMeta(quotePart) : undefined;
  const createdAt = shouldShowTimestamp ? formatMessageCreatedAt(message.createdAt) : undefined;
  const content =
    message.role === 'user' ? (
      <ContentStack gap="tight">
        <UserMessage
          variant={isSelecting ? 'selection' : 'default'}
          editingContext={isSelecting ? undefined : editingContext}
          attachments={attachments}
          message={message}
          quote={quoteFields?.quotes ? <MessageQuotePreview fields={quoteFields} /> : undefined}
        />
        {!isSelecting && message.data.editHistory?.length ? (
          <UserMessageEditHistory
            editHistory={message.data.editHistory}
            isMessageActionsEnabled={isMessageActionsEnabled}
            key={message.id}
            messageId={message.id}
          />
        ) : null}
        {accessories}
        <UserMessageFooter isMessageActionsEnabled={isMessageActionsEnabled} message={message} />
      </ContentStack>
    ) : (
      <AssistantChatMessage
        accessories={accessories}
        attachments={attachments}
        message={message}
        presentation={assistantPresentation}
        renderUsage={renderUsage}
        shouldShowDisclaimer={shouldShowDisclaimer}
        subscriptionPrompt={subscriptionPrompt}
      />
    );

  return (
    <ContentStack gap="item" size="fullWidth" testID={`chat-message-${message.id}`}>
      <MessageQuoteHighlight messageId={message.id} />
      {startsEditingContinuation && !isSelecting ? (
        <Typography.Caption testID="editing-original-continuation">
          {t('chat.input.editing.continuation')}
        </Typography.Caption>
      ) : null}
      {createdAt ? (
        <Typography.Caption align="center" format="code" testID="chat-message-time">
          {createdAt}
        </Typography.Caption>
      ) : null}
      <MessageBubble.Group
        continuation={editingContext === 'continuation' && !isSelecting}
        edgeTestID="editing-continuation-edge"
      >
        <ChatShareSelectionRow message={message}>{content}</ChatShareSelectionRow>
      </MessageBubble.Group>
    </ContentStack>
  );
});
