import {
  AnswerCarousel,
  type AnswerReaderHandle,
  type ExpandAnswerRequest,
} from '@cherrystudio/ui/components';
import { avatarMetrics } from '@cherrystudio/ui/layout';
import {
  type PropsWithChildren,
  type ReactNode,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Keyboard } from 'react-native';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { AiFailureModelSwitchContext } from '@/frontend/components/AiFailure';
import { ModelAvatar } from '@/frontend/components/Avatar';
import {
  AssistantMessage,
  MessageContentProvider,
  type MessageListItem,
  MessageSelectionActionProvider,
  useMessageSelectionAction,
} from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';

import { ChatContinuationContext } from '../../../../context/ChatContinuationContext';
import { useAgentAnswers } from '../../../../runtime';
import { ConversationMessageContent } from '../../../ConversationMessageContent';
import { useAssistantMessageActions } from '../../context/AssistantMessageActionsProvider';
import { useChatMessageRow } from '../../context/ChatMessageRowContext';
import { useChatSessionId } from '../../context/ChatSessionContext';
import { ExpandAnswerContextProvider } from '../../context/ExpandAnswerContext';
import { MessageTranslationContent } from '../../translation/MessageTranslationContent';
import { AssistantMessageToolbar } from '../AssistantMessageToolbar';
import { useAnswerGroup } from '../MessageAnswerCards';

/**
 * Hosts the answer opened from a card. The layer sits beside the transcript inside the
 * workspace's providers, so the answer renders with the same actions, attachments and
 * translations as its row; the screen hides its header and raises this region above the
 * composer while it is shown.
 */
export function ExpandedAnswerProvider({
  children,
  messages,
  renderUsage,
}: PropsWithChildren<{
  messages: readonly MessageListItem[];
  renderUsage: ((message: MessageListItem) => ReactNode) | undefined;
}>) {
  const [expanded, setExpanded] = useState<{
    request: ExpandAnswerRequest;
    selectionRejected: boolean;
  }>();
  const continuation = use(ChatContinuationContext);
  const request = expanded?.request;
  const row = useMemo(
    () =>
      request
        ? messages.find(
            (message) =>
              message.role === 'assistant' &&
              message.branch?.siblings.some((sibling) => sibling.id === request.id),
          )
        : undefined,
    [messages, request],
  );
  // Losing the branch closes the layer instead of letting it reopen on a later transcript.
  if (request && !row) setExpanded(undefined);
  const expand = useCallback((next: ExpandAnswerRequest) => {
    Keyboard.dismiss();
    const candidate = { request: next, selectionRejected: false };
    setExpanded((current) => current ?? candidate);
    void next.selection?.then((applied) => {
      if (!applied) {
        setExpanded((current) =>
          current === candidate ? { ...candidate, selectionRejected: true } : current,
        );
      }
    });
  }, []);
  const close = useCallback(() => setExpanded(undefined), []);
  return (
    <ChatContinuationContext value={request ? undefined : continuation}>
      <ExpandAnswerContextProvider value={expand}>
        <AnswerCarousel.Transcript active={Boolean(request)}>{children}</AnswerCarousel.Transcript>
        {expanded && row ? (
          <MessageContentProvider>
            <ExpandedAnswer
              row={row}
              selectionRejected={expanded.selectionRejected}
              onClosed={close}
              renderUsage={renderUsage}
              request={expanded.request}
            />
          </MessageContentProvider>
        ) : null}
      </ExpandAnswerContextProvider>
    </ChatContinuationContext>
  );
}

/**
 * The opened answer, grown from its card to cover the screen. Its model and place among the
 * answers stay at the top and its actions at the bottom; swiping across moves to another answer,
 * which then becomes the one the next message continues. Closing shrinks it back onto the card
 * now shown.
 */
function ExpandedAnswer({
  row,
  selectionRejected,
  onClosed,
  renderUsage,
  request,
}: {
  row: MessageListItem;
  selectionRejected: boolean;
  onClosed: () => void;
  renderUsage: ((message: MessageListItem) => ReactNode) | undefined;
  request: ExpandAnswerRequest;
}) {
  const { t } = useI18n();
  const { selectBranch } = useAssistantMessageActions();
  const sessionId = useChatSessionId();
  // A quote is written in the composer this layer covers, so quoting closes the layer.
  const parentSelectionAction = useMessageSelectionAction();
  const selectionAction = useMemo(
    () =>
      parentSelectionAction && {
        ...parentSelectionAction,
        onPress: (selection: { messageId: string; text: string }) => {
          parentSelectionAction.onPress(selection);
          onClosed();
        },
      },
    [onClosed, parentSelectionAction],
  );
  const siblings = row.branch?.siblings;
  const ids = useMemo(() => (siblings ?? []).map((sibling) => sibling.id), [siblings]);
  const { answers } = useAgentAnswers(sessionId, ids);
  const group = useAnswerGroup(row, answers);
  // The page moves on release; the row follows once the selection is read back.
  const [choice, setChoice] = useState(() =>
    !selectionRejected && row.id !== request.id ? { from: row.id, to: request.id } : undefined,
  );
  const [seenRejection, setSeenRejection] = useState(selectionRejected);
  if (selectionRejected && !seenRejection) {
    setSeenRejection(true);
    if (choice?.to === request.id) setChoice(undefined);
  }
  // Spent once the row shows it; kept, it would redirect the row's next return to `from`.
  if (choice?.to === row.id) setChoice(undefined);
  const shownId = choice?.from === row.id ? choice.to : row.id;
  const shownIndex = Math.max(0, ids.indexOf(shownId));
  const shown = shownId === row.id ? row : answers.get(shownId);

  const select = useCallback(
    (targetId: string) => {
      if (!selectBranch) return;
      const from = row.id;
      setChoice({ from, to: targetId });
      void selectBranch({ messageId: from, targetId }).then((applied) => {
        if (!applied)
          setChoice((current) =>
            current?.from === from && current.to === targetId ? undefined : current,
          );
      });
    },
    [row, selectBranch],
  );

  const readerRef = useRef<AnswerReaderHandle>(null);
  // A route pushed over the chat keeps back for itself.
  useFocusedBackPress(useCallback(() => readerRef.current?.close(), []));
  const model = group.models[shownIndex];
  const status = siblings?.[shownIndex]?.status;
  const actionable = shown && shown.status !== 'pending' ? shown : undefined;
  return (
    <MessageSelectionActionProvider action={selectionAction}>
      <AnswerCarousel.Reader
        ref={readerRef}
        request={request}
        shownId={shownId}
        ids={ids}
        onSelect={select}
        onClosed={onClosed}
        avatar={
          model ? (
            <ModelAvatar
              model={model.model}
              provider={model.provider}
              size={avatarMetrics.control}
            />
          ) : null
        }
        title={group.names[shownIndex]}
        status={status === 'pending' || status === 'error' ? status : undefined}
        pendingLabel={t('chat.branch.answering')}
        pageLabel={group.pageLabel}
        closeLabel={t('common.close')}
        accessibilityLabel={t('chat.branch.answers')}
        actions={actionable ? <AssistantMessageToolbar message={actionable} /> : null}
        usage={actionable ? renderUsage?.(actionable) : null}
        testID="expanded-answer"
        renderPage={(id) => <AnswerPage answer={id === row.id ? row : answers.get(id)} />}
      />
    </MessageSelectionActionProvider>
  );
}

/** One answer read in full, with its attachments and translation, in its own scroll. */
function AnswerPage({ answer }: { answer: MessageListItem | undefined }) {
  const row = useChatMessageRow(answer?.id ?? '');

  return (
    <AnswerCarousel.Page isRunning={answer?.status === 'pending'}>
      {answer ? (
        <AiFailureModelSwitchContext value={row.failureModelSwitch}>
          <ConversationMessageContent
            messageState={row.messageState}
            tools={row.tools}
            attachments={row.attachments}
          >
            <AssistantMessage message={answer}>
              <MessageTranslationContent message={answer} />
            </AssistantMessage>
          </ConversationMessageContent>
        </AiFailureModelSwitchContext>
      ) : (
        <AnswerCarousel.Skeleton />
      )}
    </AnswerCarousel.Page>
  );
}
