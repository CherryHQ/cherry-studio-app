import { ContentState } from '@cherrystudio/ui/components';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';

import type { MessageListItem, MessageRenderer } from '../types';

type MessageListRowProps = {
  /** Keeps LegendList's external invalidation token visible to the memo boundary. */
  extraData?: unknown;
  message: MessageListItem;
  renderMessage: MessageRenderer;
};

export const MessageListRow = memo(function MessageListRow({
  extraData,
  message,
  renderMessage,
}: MessageListRowProps) {
  return (
    // Isolate a failed renderer to its own row.
    <ErrorBoundary
      fallback={renderMessageFailure}
      operation="message.render"
      resetKeys={[message, extraData, renderMessage]}
    >
      <MessageRowContent message={message} renderMessage={renderMessage} />
    </ErrorBoundary>
  );
});

// The renderer runs here, inside the boundary, so a throw from the renderer
// itself is contained as well as one from the components it returns.
function MessageRowContent({ message, renderMessage }: Omit<MessageListRowProps, 'extraData'>) {
  return renderMessage(message);
}

function renderMessageFailure() {
  return <MessageRenderFailure />;
}

function MessageRenderFailure() {
  const { t } = useTranslation();

  return <ContentState.Error description={t('chat.message.renderFailed')} layout="leading" />;
}
