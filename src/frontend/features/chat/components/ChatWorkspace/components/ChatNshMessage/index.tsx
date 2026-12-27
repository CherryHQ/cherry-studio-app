import type { NshPartBinding, NshRowBinding, NshTranscriptRow } from '@cherrystudio/ui/components';
import { normalizeLatexDelimiters } from '@cherrystudio/ui/markdown';
import { lazy, Suspense, memo, useLayoutEffect, useMemo } from 'react';

import {
  ErrorPart,
  messageKeyExtractor,
  type MessageListItem,
} from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';
import { stripInternalCitationTokens } from '@/frontend/utils/messageCitations';

import { useQuoteLine } from '../../../../quotes/MessageQuotePreview';
import { useChatMessageSelection } from '../../../../share/ChatShareControls';
import { useIsChatShareSelecting } from '../../../../share/chatShareSelection';
import { useCardSession } from '../../context/ChatMessageBlocks';
import { useChatMessageRow } from '../../context/ChatMessageRowContext';
import { useVisibleTranslation } from '../../translation/MessageTranslationContent';
import { nshMessageContent } from '../../utils/nshRows';
import { useAssistantToolbar } from '../AssistantMessageToolbar';
import type { MessageUsageRenderer } from '../AssistantMessageUsage';
import { useForkOrigin } from '../ChatForkOriginDivider';
import {
  formatMessageCreatedAt,
  messageQuoteFields,
  messageHeaderModel,
  useQuestionNavigation,
  type AssistantMessagePresentation,
} from '../ChatMessage';
import { useAnswerNavigation } from '../MessageAnswerGroup';
import {
  Binding as PartBinding,
  NshInputReason,
  NshMessageParts,
  NshSources,
} from '../NshMessageParts';
import { useUserToolbar } from '../UserMessageToolbar';

const Artwork = lazy(async () => ({ default: (await import('../NshArtwork')).NshArtwork }));
const Files = lazy(async () => ({ default: (await import('../NshAttachments')).NshAttachments }));
const Card = lazy(async () => ({ default: (await import('../NshCard')).NshCard }));

type Props = {
  message: MessageListItem;
  bind: NshRowBinding;
  bindPart: NshPartBinding;
  presentation?: AssistantMessagePresentation;
  renderUsage?: MessageUsageRenderer;
};
type BindingProps = Pick<Props, 'message' | 'bind'> & { row: NshTranscriptRow };

// Bind existing subscriptions and commands only while NSH needs the row. No React message view.
export const ChatNshMessage = memo(function ChatNshMessage({
  message,
  bind,
  bindPart,
  presentation,
  renderUsage,
}: Props) {
  const { t, format } = useI18n();
  const state = useChatMessageRow(message.id);
  const selecting = useIsChatShareSelecting();
  const session = useCardSession();
  const {
    row: content,
    attachments,
    cards,
    activity,
    failure,
  } = useMemo(
    () => nshMessageContent(message, state, t, format, session),
    [message, state, t, format, session],
  );
  if (message.role === 'system' && message.systemEvent?.type === 'fork-origin')
    return (
      <Origin
        id={messageKeyExtractor(message)}
        source={message.systemEvent.sourceSessionId}
        bind={bind}
      />
    );
  const assistant = message.role === 'assistant';
  const model = assistant ? messageHeaderModel(message) : undefined;
  const row = {
    ...content,
    time: state.showsTimestamp ? formatMessageCreatedAt(message.createdAt) : undefined,
    author: assistant ? (presentation?.name ?? t('chat.backgroundReply.assistant')) : undefined,
    model: model?.name ?? message.modelName,
    editing: selecting ? undefined : state.editingContext,
    editingLabel:
      !selecting && state.startsEditingContinuation
        ? t('chat.input.editing.continuation')
        : undefined,
    disclaimer:
      assistant && !selecting && state.showsDisclaimer && message.status !== 'pending'
        ? t('chat.input.disclaimer')
        : undefined,
  };
  const props = { message, bind, row };
  if (content.role === 'system') return <Content {...props} />;
  const id = messageKeyExtractor(message);
  return (
    <>
      {selecting ? (
        <Selection {...props} />
      ) : assistant && message.branch ? (
        <BranchAnswer {...props} />
      ) : assistant ? (
        <Answer {...props} />
      ) : message.questionBranch ? (
        <BranchQuestion {...props} />
      ) : (
        <Question {...props} />
      )}
      {failure && (
        <ErrorPart
          part={failure}
          messageId={message.id}
          renderTrigger={({ title, message: detail, onPress }) => (
            <PartBinding
              id={id}
              bind={bindPart}
              name="failure"
              part={{ kind: 'error', label: title, detail, disabled: !onPress }}
              onPress={onPress}
            />
          )}
        />
      )}
      {row.waiting && !row.showReason && message.inputFileEntryIds && (
        <NshInputReason id={id} bind={bindPart} fileEntryIds={message.inputFileEntryIds} />
      )}
      {activity && (
        <NshMessageParts message={message} activity={activity} id={id} bind={bindPart} />
      )}
      {activity && row.sources && (
        <NshSources message={message} activity={activity} id={id} bind={bindPart} />
      )}
      {assistant &&
        !selecting &&
        message.status !== 'pending' &&
        renderUsage?.(message, ({ accessibilityLabel, candidates, onPress }) => (
          <PartBinding
            id={id}
            bind={bindPart}
            name="usage"
            part={{ kind: 'usage', label: accessibilityLabel, detail: candidates[0] }}
            onPress={onPress}
          />
        ))}
      <Suspense fallback={null}>
        {assistant && presentation && (
          <Artwork
            id={id}
            bind={bindPart}
            presentation={presentation}
            model={model ?? message.model}
          />
        )}
        {attachments?.length ? <Files id={id} bind={bindPart} attachments={attachments} /> : null}
        {cards?.map((card) => (
          <Card key={card.scope} card={card} id={id} messageId={message.id} bind={bindPart} />
        ))}
      </Suspense>
    </>
  );
});

function Origin({ id, source, bind }: { id: string; source: string; bind: NshRowBinding }) {
  const { title, openSource, label } = useForkOrigin(source);
  useLayoutEffect(() =>
    bind(
      id,
      { role: 'system', text: title ? label + ' · ' + title : '' },
      title ? [{ id: 'source', onPress: openSource }] : [],
    ),
  );
  return null;
}

function Content({
  message,
  bind,
  row,
  actions,
}: BindingProps & { actions?: Parameters<NshRowBinding>[2] }) {
  useLayoutEffect(() => bind(messageKeyExtractor(message), row, actions));
  return null;
}

function Selection({ message, bind, row }: BindingProps) {
  const { label, selected, disabled, toggleMessage } = useChatMessageSelection(message);
  useLayoutEffect(() =>
    bind(messageKeyExtractor(message), { ...row, selection: { label, selected, disabled } }, [
      { id: 'select', disabled, onPress: () => toggleMessage(message.id) },
    ]),
  );
  return null;
}

type Navigation = ReturnType<typeof useQuestionNavigation>;
function pageBindings(navigation?: Navigation) {
  if (!navigation) return { page: undefined, actions: [] };
  const { onPrevious, onNext, ...labels } = navigation;
  return {
    page: { ...labels, hasPrevious: !!onPrevious, hasNext: !!onNext },
    actions: [
      ...(onPrevious ? [{ id: 'previous', onPress: onPrevious }] : []),
      ...(onNext ? [{ id: 'next', onPress: onNext }] : []),
    ],
  };
}

function BranchQuestion(props: BindingProps) {
  const navigation = useQuestionNavigation(props.message);
  return <Question {...props} navigation={navigation} />;
}

function BranchAnswer(props: BindingProps) {
  const answer = useAnswerNavigation(props.message);
  return (
    <Answer
      {...props}
      row={answer ? { ...props.row, model: answer.title } : props.row}
      navigation={answer?.navigation}
    />
  );
}

function Question({ message, bind, row, navigation }: BindingProps & { navigation?: Navigation }) {
  const { page, actions } = pageBindings(navigation);
  const buttons = useUserToolbar(message);
  const quote = useQuoteLine(messageQuoteFields(message));
  useLayoutEffect(() =>
    bind(messageKeyExtractor(message), { ...row, page, buttons, quote: quote?.text }, [
      ...actions,
      ...buttons,
      ...(quote?.onPress ? [{ id: 'quote', onPress: quote.onPress }] : []),
    ]),
  );
  return null;
}

function Answer({ message, bind, row, navigation }: BindingProps & { navigation?: Navigation }) {
  const { page, actions } = pageBindings(navigation);
  const { t } = useI18n();
  const { subscriptionPrompt } = useChatMessageRow(message.id);
  const prompt = message.status !== 'pending' ? subscriptionPrompt : undefined;
  const toolbar = useAssistantToolbar(message);
  const binding = {
    message,
    bind,
    row: {
      ...row,
      page,
      subscription: prompt
        ? {
            notice: t('chat.subscription.switchNotice', { plan: prompt.planName || 'CherryAI' }),
            label: t('cloud.subscription.useModel'),
          }
        : undefined,
      buttons: toolbar?.pinned,
      more: toolbar?.menuItems.length
        ? { label: toolbar.more.label, items: toolbar.menuItems }
        : undefined,
    },
    actions: [
      ...actions,
      ...(toolbar?.pinned ?? []),
      ...(toolbar?.menuItems ?? []),
      ...(prompt ? [{ id: 'subscription', onPress: prompt.open }] : []),
    ],
  };
  return (
    <>
      {toolbar?.translation?.state.visible ? (
        <TranslatedAnswer {...binding} translation={toolbar.translation} />
      ) : (
        <Content {...binding} />
      )}
      {toolbar?.picker}
    </>
  );
}

function TranslatedAnswer({
  translation,
  actions,
  row,
  ...props
}: BindingProps & {
  translation: Parameters<typeof useVisibleTranslation>[0]['translation'];
  actions: NonNullable<Parameters<NshRowBinding>[2]>;
}) {
  const { markdown, running, notice, action, hide, language } = useVisibleTranslation({
    message: props.message,
    translation,
  });
  const text = normalizeLatexDelimiters(stripInternalCitationTokens(markdown, 'markdown'), running);
  return (
    <Content
      {...props}
      row={{ ...row, translation: { text, running, notice, action, hide, language } }}
      actions={[...actions, ...(action ? [action] : []), ...language.items, hide]}
    />
  );
}
