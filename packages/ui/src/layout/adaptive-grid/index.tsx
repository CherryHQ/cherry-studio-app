import { Children, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { ColumnGrid } from '../column-grid';
import { ContentStack, Inline } from '../content-stack';
import { useLayoutWidth } from '../use-layout-width';

/** Measure the actual reading column. Its width may differ from the window on both
 * sides of a fold, in split view, and when the conversation has a docked sidebar. */
export function AdaptiveGrid({
  children,
  layout = 'equal',
}: {
  children: ReactNode;
  layout?: 'primary' | 'equal';
}) {
  const { width, onLayout } = useLayoutWidth();
  const { fontScale } = useWindowDimensions();
  const { fontSize } = useResolveClassNames('text-base');
  const items = Children.toArray(children);
  const count = items.length;
  const column = (Number(fontSize) || 16) * Math.max(1, fontScale) * 14;
  const primary = layout === 'primary' && count === 2;
  const columns =
    count >= 3 && width >= 3 * column + 32
      ? 3
      : count >= 2 && width >= (primary ? 2.5 : 2) * column + 16
        ? 2
        : 1;
  return (
    <ContentStack onLayout={onLayout}>
      {primary && columns === 2 ? (
        <Inline gap="group" align="start">
          <View className="min-w-0 flex-[3]">{items[0]}</View>
          <View className="min-w-0 flex-[2]">{items[1]}</View>
        </Inline>
      ) : (
        <ColumnGrid columns={columns} gap="group">
          {children}
        </ColumnGrid>
      )}
    </ContentStack>
  );
}
