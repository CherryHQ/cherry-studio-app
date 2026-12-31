import { memo, use, useMemo } from 'react';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import { NavigationReadingContext } from '../../../layout/reading-dock';
import { EdgeScrim } from '../../../materials/edge-scrim';

const locations = [0, 0.38, 1] as const;
const style = { bottom: 0, left: 0, position: 'absolute', right: 0, top: -18 } as const;

/** Preserve a hint of the chat canvas between the input and the navigation controls. */
export const DockFade = memo(function DockFade({ chat }: { chat: boolean }) {
  const progress = use(NavigationReadingContext)?.progress;
  // The lowered composer owns the bottom edge. Don't paint the dock scrim over its field.
  const fade = useAnimatedStyle(() => ({
    opacity: 1 - Math.min(1, (progress?.get() ?? 0) / 0.35),
  }));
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
    <Animated.View className="absolute inset-0" pointerEvents="none" style={fade}>
      <EdgeScrim colors={chat ? chatColors : defaultColors} locations={locations} style={style} />
    </Animated.View>
  );
});
