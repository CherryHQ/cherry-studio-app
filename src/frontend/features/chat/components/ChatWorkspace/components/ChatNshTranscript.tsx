import {
  MessagePart,
  NshTranscript,
  type NshTranscriptLabels,
  useToast,
} from '@cherrystudio/ui/components';
import { type ComponentProps, useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';
import {
  type MessageListItem,
  MessageListRow,
  type MessageRenderer,
  messageListMemory,
  MessageStepDetail,
  SourceGroup,
  useReasoningPreviews,
} from '@/frontend/components/Message';
import { useSubagents } from '@/frontend/components/Subagent';
import { usePreference } from '@/frontend/data/hooks';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { resolveMessageCitations } from '@/frontend/utils/messageCitations';

import { useChatMessageRows } from '../context/ChatMessageRowContext';
import { useNshAvatar } from '../hooks/useNshAvatar';
import { useNshMessageActions } from '../hooks/useNshMessageActions';
import { useNshThumbnails } from '../hooks/useNshThumbnails';
import {
  useTranslationWindow,
  visibleTranslationSource,
} from '../translation/MessageTranslationProvider';
import { createNshRowProjector } from '../utils/nshRows';
import type { AssistantMessagePresentation } from './ChatMessage';
import { ChatNshActions } from './ChatNshActions';

type Props = Pick<
  ComponentProps<typeof NshTranscript>,
  | 'ref'
  | 'scrollProgress'
  | 'contentBottomInset'
  | 'contentTopInset'
  | 'dockHeight'
  | 'onLoadOlder'
  | 'onReady'
  | 'enteringMessageId'
> & {
  dataKey: string;
  assistant: AssistantMessagePresentation;
  startAtEnd: boolean;
  messages: readonly MessageListItem[];
  renderMessage: MessageRenderer;
  disclaimerMessageId?: string;
  onFallback: () => void;
};

export function ChatNshTranscript(props: Props) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const fail = useCommittedCallback(() => {
    props.onFallback();
    toast.show({ label: t('chat.nsh.failed'), variant: 'danger' });
  });
  const fallback = <ReturnToStandard onFailure={fail} />;
  return (
    <ErrorBoundary operation="chat.nsh" fallback={() => fallback}>
      <Reader {...props} onFailure={fail} />
    </ErrorBoundary>
  );
}

function ReturnToStandard({ onFailure }: { onFailure: () => void }) {
  useLayoutEffect(onFailure, [onFailure]);
  return null;
}

function Reader({
  dataKey,
  startAtEnd,
  messages,
  assistant,
  renderMessage,
  disclaimerMessageId,
  ...props
}: Props & { onFailure: () => void }) {
  const { t } = useTranslation();
  const avatar = useNshAvatar(assistant);
  const [autoCollapse] = usePreference('chat.process.auto_collapse');
  const [anchor] = useState(() => (startAtEnd ? undefined : messageListMemory.read(dataKey)));
  const project = useMemo(() => createNshRowProjector(t), [t]);
  const subagents = useSubagents();
  const states = useChatMessageRows();
  const translations = useTranslationWindow();
  const [visible, setVisible] = useState<{ images: string[]; reasoning: string[] }>({
    images: [],
    reasoning: [],
  });
  const thumbnails = useNshThumbnails(messages, visible.images);
  const previews = useReasoningPreviews(messages, visible.reasoning);
  const rows = useMemo(
    () =>
      messages.map((message) => {
        const state = states?.get(message.id);
        const source = translations.store && visibleTranslationSource(message, state);
        return project(message, {
          showDisclaimer: message.id === disclaimerMessageId,
          state,
          translation: source ? translations.store?.get(source) : undefined,
          subagents,
          thumbnails: visible.images.includes(message.id) ? thumbnails : undefined,
          previews: previews[message.id],
        });
      }),
    [
      disclaimerMessageId,
      messages,
      project,
      states,
      subagents,
      thumbnails,
      translations,
      visible,
      previews,
    ],
  );
  const { onAction, busy, quoteLabel, panel, selected, selectedRow, close } = useNshMessageActions(
    messages,
    rows,
    states,
    subagents,
  );
  const labels = useMemo<NshTranscriptLabels>(
    () => ({
      copy: t('common.copy'),
      retry: t('common.retry'),
      regenerate: t('chat.messageActions.regenerate'),
      more: t('common.more'),
      quote: quoteLabel,
      previous: t('chat.branch.previous'),
      next: t('chat.branch.next'),
      previousQuestion: t('chat.branch.previousQuestion'),
      nextQuestion: t('chat.branch.nextQuestion'),
    }),
    [t, quoteLabel],
  );

  return (
    <>
      <NshTranscript
        {...props}
        assistant={assistant.name}
        avatar={avatar}
        busy={busy}
        autoCollapse={autoCollapse}
        labels={labels}
        rows={rows}
        renderInlineRow={(index) => (
          <MessageListRow message={messages[index]} renderMessage={renderMessage} />
        )}
        initialMessageId={anchor?.key}
        initialOffset={anchor ? Math.max(0, anchor.offset + props.contentTopInset) : undefined}
        onPosition={(id, offset) =>
          messageListMemory.write(
            dataKey,
            id ? { key: id, offset: offset - props.contentTopInset } : null,
          )
        }
        onAction={onAction}
        onVisibleContent={setVisible}
        showDetails={t('chat.nsh.details')}
        scrollToBottom={t('chat.message.scrollToBottom')}
      />
      {panel && selected && selectedRow ? (
        <ReaderDetail
          key={selected.id}
          panel={panel}
          message={selected}
          row={selectedRow}
          renderMessage={renderMessage}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function ReaderDetail({
  panel,
  message,
  row,
  renderMessage,
  onClose,
}: {
  panel: NonNullable<ReturnType<typeof useNshMessageActions>['panel']>;
  message: MessageListItem;
  row: NonNullable<ReturnType<typeof useNshMessageActions>['selectedRow']>;
  renderMessage: MessageRenderer;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  switch (panel.kind) {
    case 'more':
      return <ChatNshActions message={message} onClose={onClose} />;
    case 'sources': {
      const parts = message.data.parts ?? [];
      const citations = resolveMessageCitations(parts, message.data.citationSources);
      return (
        <SourceGroup
          parts={parts}
          additionalSources={message.data.citationSources}
          citationNumberBySourceId={citations.sourceNumberById}
          focusNumber={panel.focusNumber}
          onClose={onClose}
        />
      );
    }
    case 'step': {
      const step = row.meta?.process?.find((item) => item.index === panel.index);
      if (step)
        return (
          <MessageStepDetail
            index={step.index}
            message={message}
            title={step.label}
            onClose={onClose}
          />
        );
      break;
    }
  }
  return (
    <MessagePart.Detail
      onClose={onClose}
      title={t(message.status === 'error' ? 'chat.errorPart.detail.title' : 'chat.nsh.details')}
    >
      {renderMessage(message)}
    </MessagePart.Detail>
  );
}
