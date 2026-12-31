import {
  BackgroundPressExclusion,
  ContextMenuExclusion,
  Button,
  Typography,
  MessageAuthor,
  MessageActions,
  MessageMenu,
  MessageBubble,
  MessageFooter,
  PageControls,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack, avatarMetrics } from '@cherrystudio/ui/layout';
import { memo, type ReactNode, useCallback } from 'react';

import { AgentAvatar, ModelAvatar } from '@/frontend/components/Avatar';
import {
  AssistantMessage,
  type MessageListItem,
  ScheduledRunReportPart,
  UserMessage,
  useMessageListDisclosureToggle,
} from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';
import { getScheduledRunReportOnlyPart } from '@/shared/data/types/scheduledRunReport';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { MessageQuoteHighlight } from '../../../../quotes/MessageQuoteHighlight';
import { MessageQuotePreview } from '../../../../quotes/MessageQuotePreview';
import { ChatShareSelectionRow } from '../../../../share/ChatShareControls';
import { useIsChatShareSelecting } from '../../../../share/chatShareSelection';
import { useBrowserPreview } from '../../../BrowserPreviewProvider';
import { useAssistantMessageActions } from '../../context/AssistantMessageActionsProvider';
import type { ChatSubscriptionPrompt } from '../../context/ChatMessageRowContext';
import { MessageTranslationContent } from '../../translation/MessageTranslationContent';
import { hasCopyableAssistantMessageText } from '../../utils/copyAssistantMessageText';
import { AssistantMessageMenu, AssistantMessageToolbar } from '../AssistantMessageToolbar';
import { MessageAnswerGroup } from '../MessageAnswerGroup';
import { UserMessageToolbar } from '../UserMessageToolbar';

export type AssistantMessagePresentation = Readonly<{
  avatar?: null | string;
  avatarUri?: null | string;
  emoji?: string;
  name: string;
}>;

export type MessageActionMode = 'none' | 'toolbar' | 'menu';

type ChatMessageProps = {
  assistantPresentation: AssistantMessagePresentation;
  actionMode: MessageActionMode;
  message: MessageListItem;
  shouldShowDisclaimer?: boolean;
  subscriptionPrompt?: ChatSubscriptionPrompt;
  shouldShowTimestamp: boolean;
  showsModelChange?: boolean;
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
  const { t } = useI18n();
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
  actionMode,
  showsModelChange,
  renderUsage,
  shouldShowDisclaimer = false,
  subscriptionPrompt,
}: {
  accessories: ReactNode;
  attachments: ReactNode;
  message: MessageListItem;
  presentation: AssistantMessagePresentation;
  actionMode: MessageActionMode;
  showsModelChange?: boolean;
  renderUsage: ((message: MessageListItem) => ReactNode) | undefined;
  shouldShowDisclaimer?: boolean;
  subscriptionPrompt?: ChatSubscriptionPrompt;
}) {
  const { selectBranch } = useAssistantMessageActions();
  const isSelecting = useIsChatShareSelecting();
  const activity = useBrowserPreview(message);
  const isGrouped = Boolean(message.branch && selectBranch && !isSelecting);
  const showMenu = actionMode === 'menu' && !isSelecting;
  const wrapAnswer = useCallback(
    (body: ReactNode, preview = false) => (
      <AssistantMessageMenu
        key={message.id}
        message={message}
        renderUsage={renderUsage}
        preview={preview}
      >
        {body}
      </AssistantMessageMenu>
    ),
    [message, renderUsage],
  );
  const header = !showMenu ? (
    <AssistantMessageHeader message={message} presentation={presentation} />
  ) : showsModelChange && message.model && !message.branch ? (
    <Inline gap="snug" testID="assistant-message-model">
      <ModelAvatar model={message.model} size={avatarMetrics.attribution} />
      <Typography.Caption numberOfLines={1} fit="compress">
        {message.model.name}
      </Typography.Caption>
    </Inline>
  ) : null;
  const extras = (
    <>
      {attachments ? (
        <ContentStack gap="compact" size="fullWidth">
          {attachments}
        </ContentStack>
      ) : null}
      {accessories}
      <AssistantMessageFooter
        actions={
          actionMode === 'toolbar' ? <AssistantMessageToolbar message={message} /> : undefined
        }
        isSelecting={isSelecting}
        message={message}
        renderUsage={showMenu ? undefined : renderUsage}
        shouldShowDisclaimer={shouldShowDisclaimer}
        subscriptionPrompt={subscriptionPrompt}
      />
    </>
  );

  const answer = (
    <AssistantMessage message={message} activity={activity}>
      {extras}
    </AssistantMessage>
  );
  return (
    <ContentStack gap="control" size="fullWidth">
      {header}
      {isGrouped ? (
        <ContentStack gap="control" size="fullWidth" pointerEvents={isSelecting ? 'none' : 'auto'}>
          <MessageAnswerGroup
            message={message}
            activity={activity}
            wrapAnswer={showMenu ? wrapAnswer : undefined}
          >
            {extras}
          </MessageAnswerGroup>
        </ContentStack>
      ) : showMenu ? (
        wrapAnswer(answer)
      ) : (
        answer
      )}
    </ContentStack>
  );
}

function AssistantMessageFooter({
  actions,
  isSelecting,
  message,
  renderUsage,
  shouldShowDisclaimer,
  subscriptionPrompt,
}: {
  actions?: ReactNode;
  isSelecting: boolean;
  message: MessageListItem;
  renderUsage: ((message: MessageListItem) => ReactNode) | undefined;
  shouldShowDisclaimer: boolean;
  subscriptionPrompt?: ChatSubscriptionPrompt;
}) {
  const { t } = useI18n();
  const { id, status } = message;
  const phase = status === 'pending' ? 'pending' : isSelecting ? 'hidden' : 'settled';

  return (
    <MessageFooter
      id={id}
      phase={phase}
      actions={actions}
      usage={phase === 'settled' ? renderUsage?.(message) : undefined}
      disclaimer={shouldShowDisclaimer ? t('chat.input.disclaimer') : undefined}
      disclaimerTestID="assistant-message-disclaimer"
      notice={
        subscriptionPrompt && phase === 'settled' ? (
          <ContextMenuExclusion>
            <BackgroundPressExclusion>
              <Inline gap="compact" wrap testID="chat-subscription-prompt">
                <Typography.Caption>
                  {t('chat.subscription.switchNotice', {
                    plan: subscriptionPrompt.planName || 'CherryAI',
                  })}
                </Typography.Caption>
                <Button
                  onPress={subscriptionPrompt.open}
                  shape="pill"
                  size="xs"
                  variant="secondary"
                >
                  {t('cloud.subscription.useModel')}
                </Button>
              </Inline>
            </BackgroundPressExclusion>
          </ContextMenuExclusion>
        ) : null
      }
    >
      <MessageTranslationContent message={message} />
    </MessageFooter>
  );
}

/** The versions of an edited question, also available during generation. */
function UserQuestionBranch({ message }: { message: MessageListItem }) {
  const { t, format } = useI18n();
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
    <PageControls
      previousLabel={t('chat.branch.previousQuestion')}
      nextLabel={t('chat.branch.nextQuestion')}
      countLabel={`${format.number(index + 1)}/${format.number(siblings.length)}`}
      pageLabel={t('chat.branch.questionPage', { index: index + 1, total: siblings.length })}
      onPrevious={previous ? () => show(previous) : undefined}
      onNext={next ? () => show(next) : undefined}
      testID="question-version"
    />
  );
}

function UserMessageFooter({
  message,
  actions,
}: {
  message: MessageListItem;
  actions?: ReactNode;
}) {
  const isSelecting = useIsChatShareSelecting();
  const { selectBranch } = useAssistantMessageActions();
  const hasBranch = !!selectBranch && (message.questionBranch?.siblings.length ?? 0) >= 2;
  if (isSelecting || (!hasBranch && !actions)) return null;
  return (
    <MessageActions.User>
      {hasBranch ? <UserQuestionBranch message={message} /> : null}
      {actions}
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
  actionMode,
  message,
  shouldShowDisclaimer = false,
  subscriptionPrompt,
  shouldShowTimestamp,
  showsModelChange,
  attachments,
  accessories,
  renderUsage,
  editingContext,
  startsEditingContinuation = false,
}: ChatMessageProps) {
  const { t } = useI18n();
  const isSelecting = useIsChatShareSelecting();
  const quotePart = message.data.parts?.find(
    (part) => part.type === 'text' && readCherryMeta(part)?.quotes,
  );
  const quoteFields = quotePart?.type === 'text' ? readCherryMeta(quotePart) : undefined;
  const scheduledRunReport = getScheduledRunReportOnlyPart(message.role, message.data.parts);
  const createdAt = shouldShowTimestamp ? formatMessageCreatedAt(message.createdAt) : undefined;
  if (scheduledRunReport) {
    return (
      <ContentStack gap="item" size="fullWidth" testID={`chat-message-${message.id}`}>
        {createdAt ? (
          <Typography.Caption align="center" format="code" testID="chat-message-time">
            {createdAt}
          </Typography.Caption>
        ) : null}
        <ScheduledRunReportPart data={scheduledRunReport.data} />
      </ContentStack>
    );
  }
  const canShowQuestionActions =
    message.role === 'user' &&
    actionMode !== 'none' &&
    !isSelecting &&
    message.status !== 'pending' &&
    (hasCopyableAssistantMessageText(message.data.parts ?? []) ||
      message.data.parts?.some((part) => part.type === 'file'));
  const userMessage =
    message.role === 'user' ? (
      <UserMessage
        variant={isSelecting ? 'selection' : 'default'}
        editingContext={isSelecting ? undefined : editingContext}
        attachments={attachments}
        message={message}
        quote={quoteFields?.quotes ? <MessageQuotePreview fields={quoteFields} /> : undefined}
      />
    ) : null;
  const content =
    message.role === 'user' ? (
      <ContentStack gap="tight">
        {canShowQuestionActions && actionMode === 'menu' ? (
          <MessageMenu
            key={message.id}
            label={t('chat.messageActions.menu')}
            testID="user-message-press"
            menu={
              <UserMessageToolbar
                message={message}
                variant="menu"
                timestamp={formatMessageCreatedAt(message.createdAt)}
              />
            }
          >
            {userMessage}
          </MessageMenu>
        ) : (
          userMessage
        )}
        {accessories}
        <UserMessageFooter
          message={message}
          actions={
            canShowQuestionActions && actionMode === 'toolbar' ? (
              <UserMessageToolbar message={message} />
            ) : undefined
          }
        />
      </ContentStack>
    ) : (
      <AssistantChatMessage
        accessories={accessories}
        attachments={attachments}
        message={message}
        presentation={assistantPresentation}
        actionMode={actionMode}
        showsModelChange={showsModelChange}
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
