import { useLayoutEffect, useMemo, useState } from 'react';

import { MarkdownText } from '@/frontend/components/MarkdownText';

import { useMessageListLiveTailVisible } from '../list/MessageListLiveTailContext';
import { useMessageSelectionAction } from './MessageSelectionActionContext';

type PartMarkdownProps = {
  isStreaming: boolean;
  markdown: string;
  messageId?: string;
  selectable?: boolean;
};

/**
 * A streaming part grows at the list's end. While that end is off screen, the
 * native renderer keeps the last shown text instead of re-parsing and re-laying
 * out the whole part for content nobody can see; it catches up when the end
 * comes back into view or the part finishes.
 */
export function PartMarkdown({
  isStreaming,
  markdown,
  messageId,
  selectable = true,
}: PartMarkdownProps) {
  const isLiveTailVisible = useMessageListLiveTailVisible(isStreaming);
  const action = useMessageSelectionAction();
  const selectionAction = useMemo(
    () =>
      action && messageId
        ? { label: action.label, onPress: (text: string) => action.onPress({ messageId, text }) }
        : undefined,
    [action, messageId],
  );
  const [shownMarkdown, setShownMarkdown] = useState(markdown);
  const isHeld = isStreaming && !isLiveTailVisible;
  useLayoutEffect(() => {
    if (!isHeld && shownMarkdown !== markdown) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- snapshot last visible tail before scrolling off screen
      setShownMarkdown(markdown);
    }
  }, [isHeld, markdown, shownMarkdown]);

  return (
    <MarkdownText
      isStreaming={isStreaming}
      markdown={isHeld ? shownMarkdown : markdown}
      selectable={selectable}
      selectionAction={selectionAction}
    />
  );
}
