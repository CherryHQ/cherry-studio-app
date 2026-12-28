import { memo, useMemo } from 'react';
import { useResolveClassNames } from 'uniwind';

import { EdgeScrim } from '../../../materials/edge-scrim';

const locations = [0, 0.38, 1] as const;
const style = { bottom: 0, left: 0, position: 'absolute', right: 0, top: -18 } as const;

/** Preserve a hint of the chat canvas between the input and the navigation controls. */
export const DockFade = memo(function DockFade({ chat }: { chat: boolean }) {
  const { backgroundColor: bgSolid } = useResolveClassNames('bg-background');
  const { backgroundColor: bgClear } = useResolveClassNames('bg-background/0');
  const { backgroundColor: chatSolid } = useResolveClassNames('bg-chat-background');
  const { backgroundColor: chatMiddle } = useResolveClassNames('bg-chat-background/70');
  const { backgroundColor: chatClear } = useResolveClassNames('bg-chat-background/0');

  const defaultColors = useMemo(
    () => [bgClear ?? 'transparent', bgSolid ?? 'transparent', bgSolid ?? 'transparent'] as const,
    [bgClear, bgSolid],
  );
  const chatColors = useMemo(
    () =>
      [
        chatClear ?? 'transparent',
        chatMiddle ?? chatSolid ?? 'transparent',
        chatSolid ?? 'transparent',
      ] as const,
    [chatClear, chatMiddle, chatSolid],
  );

  return (
    <EdgeScrim colors={chat ? chatColors : defaultColors} locations={locations} style={style} />
  );
});
