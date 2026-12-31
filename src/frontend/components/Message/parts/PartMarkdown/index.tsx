import { useMessageListLiveTailVisible } from '@cherrystudio/ui/layout';
import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { MarkdownText } from '@/frontend/components/MarkdownText';

import type { MessageBlocks } from '../MessageBlockContext';
import { useMessageSelectionAction } from '../MessageSelectionActionContext';

type PartMarkdownProps = {
  blocks?: MessageBlocks;
  isStreaming: boolean;
  markdown: string;
  messageId?: string;
  selectable?: boolean;
  selecting?: boolean;
};

const subscribeToNothing = () => () => {};
const getEmptySnapshot = () => undefined;

function createMarkdownSnapshot(initialMarkdown: string) {
  let markdown = initialMarkdown;
  const listeners = new Set<() => void>();
  return {
    get: () => markdown,
    set(next: string) {
      if (markdown === next) return;
      markdown = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * A streaming part grows at the list's end. While that end is off screen, the
 * native renderer keeps the last shown text instead of re-parsing and re-laying
 * out the whole part for content nobody can see; it catches up when the end
 * comes back into view or the part finishes.
 */
export function PartMarkdown({
  blocks,
  isStreaming,
  markdown,
  messageId,
  selectable = true,
  selecting = false,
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
  const [snapshot] = useState(() => createMarkdownSnapshot(markdown));
  // Native handles refer to the displayed string. Keep its offsets stable until
  // the user ends selection, including a final chunk arriving in the meantime.
  const isHeld = selecting || (isStreaming && !isLiveTailVisible);
  const heldMarkdown = useSyncExternalStore(
    isHeld ? snapshot.subscribe : subscribeToNothing,
    isHeld ? snapshot.get : getEmptySnapshot,
  );
  useLayoutEffect(() => {
    if (!isHeld) snapshot.set(markdown);
  }, [isHeld, markdown, snapshot]);

  return (
    <MarkdownText
      blocks={blocks}
      isStreaming={isStreaming}
      markdown={heldMarkdown ?? markdown}
      selectable={selectable}
      selectionAction={selectionAction}
    />
  );
}
