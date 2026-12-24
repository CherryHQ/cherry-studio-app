import type { NshPartBinding, NshRowBinding, NshTranscriptRow } from '@cherrystudio/ui/components';
import { lazy, Suspense, memo, useLayoutEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { messageKeyExtractor, type MessageListItem } from '@/frontend/components/Message';

import { useQuoteLine } from '../../../quotes/MessageQuotePreview';
import { useChatMessageSelection } from '../../../share/ChatShareControls';
import { useIsChatShareSelecting } from '../../../share/chatShareSelection';
import { useCardSession } from '../context/ChatMessageBlocks';
import { useChatMessageRow } from '../context/ChatMessageRowContext';
import { nshMessageContent } from '../utils/nshRows';
import { useAssistantToolbar } from './AssistantMessageToolbar';
import { useForkOrigin } from './ChatForkOriginDivider';
import {
  formatMessageCreatedAt,
  messageQuoteFields,
  type AssistantMessagePresentation,
} from './ChatMessage';
import { useUserToolbar } from './UserMessageToolbar';

const Files = lazy(async () => ({ default: (await import('./NshAttachments')).NshAttachments }));
const Card = lazy(async () => ({ default: (await import('../../GenerativeUI/NshCard')).NshCard }));

type Props = {
  message: MessageListItem;
  bind: NshRowBinding;
  bindPart: NshPartBinding;
  presentation?: AssistantMessagePresentation;
};
type BindingProps = Pick<Props, 'message' | 'bind'> & { row: NshTranscriptRow };

// Bind existing subscriptions and commands only while NSH needs the row. No React message view.
export const ChatNshMessage = memo(function ChatNshMessage({
  message,
  bind,
  bindPart,
  presentation,
}: Props) {
  const { t, i18n } = useTranslation();
  const state = useChatMessageRow(message.id);
  const selecting = useIsChatShareSelecting();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const session = useCardSession();
  const {
    row: content,
    attachments,
    cards,
  } = useMemo(
    () => nshMessageContent(message, state, t, locale, session),
    [message, state, t, locale, session],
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
  const row = {
    ...content,
    time: state.showsTimestamp ? formatMessageCreatedAt(message.createdAt) : undefined,
    author: assistant ? (presentation?.name ?? t('chat.backgroundReply.assistant')) : undefined,
    model: assistant ? (message.model?.name ?? message.modelName) : undefined,
    disclaimer:
      assistant && state.showsDisclaimer && message.status !== 'pending'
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
      ) : assistant ? (
        <Answer {...props} />
      ) : (
        <Question {...props} />
      )}
      <Suspense fallback={null}>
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

function Content({ message, bind, row }: BindingProps) {
  useLayoutEffect(() => bind(messageKeyExtractor(message), row));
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

function Question({ message, bind, row }: BindingProps) {
  const buttons = useUserToolbar(message);
  const quote = useQuoteLine(messageQuoteFields(message));
  useLayoutEffect(() =>
    bind(messageKeyExtractor(message), { ...row, buttons, quote: quote?.text }, [
      ...buttons,
      ...(quote?.onPress ? [{ id: 'quote', onPress: quote.onPress }] : []),
    ]),
  );
  return null;
}

function Answer({ message, bind, row }: BindingProps) {
  const toolbar = useAssistantToolbar(message);
  const translation = toolbar?.translation?.state;
  useLayoutEffect(() =>
    bind(
      messageKeyExtractor(message),
      {
        ...row,
        buttons: toolbar?.pinned,
        more: toolbar?.menuItems.length
          ? { label: toolbar.more.label, items: toolbar.menuItems }
          : undefined,
        translation: translation?.visible ? translation.content : undefined,
      },
      toolbar ? [...toolbar.pinned, ...toolbar.menuItems] : [],
    ),
  );
  return toolbar?.picker ?? null;
}
