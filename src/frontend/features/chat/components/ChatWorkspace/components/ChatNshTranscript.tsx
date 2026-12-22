import {
  MessagePart,
  NshTranscript,
  type NshTranscriptLabels,
  type NshTranscriptToolbar,
  useToast,
} from '@cherrystudio/ui/components';
import { type ComponentProps, useRef, useLayoutEffect, useMemo, useState } from 'react';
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
import { deepEqual } from '@/shared/utils/deepEqual';

import { useChatMessageRows } from '../context/ChatMessageRowContext';
import { useNshMessageActions } from '../hooks/useNshMessageActions';
import { useNshThumbnails } from '../hooks/useNshThumbnails';
import { MessageTranslationContent } from '../translation/MessageTranslation';
import { createNshRowProjector } from '../utils/nshRows';
import { type AssistantMessagePresentation, AssistantMessageHeader } from './ChatMessage';
import { ChatNshActions, type BindToolbar } from './ChatNshActions';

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
  showUsage: boolean;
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
  showUsage,
  ...props
}: Props & { onFailure: () => void }) {
  const { t } = useTranslation();
  const [autoCollapse] = usePreference('chat.process.auto_collapse');
  const [anchor] = useState(() => (startAtEnd ? undefined : messageListMemory.read(dataKey)));
  const project = useMemo(() => createNshRowProjector(t, autoCollapse), [t, autoCollapse]);
  const subagents = useSubagents();
  const states = useChatMessageRows();
  const handlers = useRef(new Map<string, (action: string) => void>());
  const [toolbars, setToolbars] = useState(() => new Map<string, NshTranscriptToolbar>());
  const bind: BindToolbar = useCommittedCallback((id, binding) => {
    if (binding) handlers.current.set(id, binding.press);
    else handlers.current.delete(id);
    setToolbars((current) => {
      if (deepEqual(current.get(id), binding?.toolbar)) return current;
      const next = new Map(current);
      if (binding) next.set(id, binding.toolbar);
      else next.delete(id);
      return next;
    });
  });
  const [visible, setVisible] = useState<{ images: string[]; reasoning: string[] }>({
    images: [],
    reasoning: [],
  });
  const thumbnails = useNshThumbnails(messages, visible.images);
  const previews = useReasoningPreviews(messages, visible.reasoning);
  const content = useMemo(
    () =>
      messages.map((message) => {
        const state = states?.get(message.id);
        return project(message, {
          state,
          subagents,
          thumbnails: visible.images.includes(message.id) ? thumbnails : undefined,
          previews: previews[message.id],
        });
      }),
    [messages, project, states, subagents, thumbnails, visible, previews],
  );
  const rows = useMemo(
    () =>
      content.map((row) => {
        const toolbar = toolbars.get(row.id);
        return toolbar && !row.meta?.inline && !row.pending ? { ...row, toolbar } : row;
      }),
    [content, toolbars],
  );
  const { onAction, quoteLabel, panel, selected, selectedRow, close } = useNshMessageActions(
    messages,
    rows,
    subagents,
  );
  const labels = useMemo<NshTranscriptLabels>(
    () => ({
      copy: t('common.copy'),
      quote: quoteLabel,
    }),
    [t, quoteLabel],
  );

  return (
    <>
      <NshTranscript
        {...props}
        renderHeader={(index) => (
          <AssistantMessageHeader model={messages[index].model} presentation={assistant} />
        )}
        renderTranslation={(index) => <MessageTranslationContent message={messages[index]} />}
        renderToolbar={(index) => (
          <ChatNshActions
            key={messages[index].id}
            message={messages[index]}
            bind={bind}
            showUsage={showUsage}
          />
        )}
        onToolbarPress={(id, action) => handlers.current.get(id)?.(action)}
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
