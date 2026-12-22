import { NshTranscript, useToast } from '@cherrystudio/ui/components';
import { type ComponentProps, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';
import {
  MessageContent,
  type MessageListItem,
  MessageListRow,
  type MessageRenderer,
  messageKeyExtractor,
  messageListMemory,
} from '@/frontend/components/Message';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';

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
  extraData?: unknown;
  startAtEnd: boolean;
  messages: readonly MessageListItem[];
  renderMessage: MessageRenderer;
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
  extraData,
  renderMessage,
  ...props
}: Props & { onFailure: () => void }) {
  const { t } = useTranslation();
  const [anchor] = useState(() => (startAtEnd ? undefined : messageListMemory.read(dataKey)));
  return (
    <MessageContent>
      <NshTranscript
        {...props}
        messages={messages}
        keyExtractor={messageKeyExtractor}
        renderRow={(message) => (
          <MessageListRow message={message} extraData={extraData} renderMessage={renderMessage} />
        )}
        initialMessageId={anchor?.key}
        initialOffset={anchor ? Math.max(0, anchor.offset + props.contentTopInset) : undefined}
        onPosition={(id, offset) =>
          messageListMemory.write(
            dataKey,
            id ? { key: id, offset: offset - props.contentTopInset } : null,
          )
        }
        scrollToBottom={t('chat.message.scrollToBottom')}
      />
    </MessageContent>
  );
}
