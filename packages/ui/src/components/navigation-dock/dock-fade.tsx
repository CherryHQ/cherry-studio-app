import { useMemo } from 'react';
import { useResolveClassNames } from 'uniwind';

import { EdgeScrim } from '../../materials/edge-scrim';

const locations = [0, 0.38, 1] as const;
const style = { bottom: 0, left: 0, position: 'absolute', right: 0, top: -18 } as const;

/** Preserve a hint of the chat canvas between the input and the navigation controls. */
export function DockFade({ chat }: { chat: boolean }) {
  const { backgroundColor: solid } = useResolveClassNames(
    chat ? 'bg-chat-background' : 'bg-background',
  );
  const { backgroundColor: middle } = useResolveClassNames(
    chat ? 'bg-chat-background/70' : 'bg-background',
  );
  const { backgroundColor: clear } = useResolveClassNames(
    chat ? 'bg-chat-background/0' : 'bg-background/0',
  );
  const colors = useMemo(
    () =>
      [clear ?? 'transparent', middle ?? solid ?? 'transparent', solid ?? 'transparent'] as const,
    [clear, middle, solid],
  );

  return <EdgeScrim colors={colors} locations={locations} style={style} />;
}
