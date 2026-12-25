import { Children, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { Inline } from '../content-stack';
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
  const { fontSize, gap } = useResolveClassNames('text-base gap-4');
  const gutter = Number(gap) || 16;
  const items = Children.toArray(children);
  const count = items.length;
  const column = (Number(fontSize) || 16) * Math.max(1, fontScale) * 14;
  const primary = layout === 'primary' && count === 2;
  const columns =
    count >= 3 && width >= 3 * column + 2 * gutter
      ? 3
      : count >= 2 && width >= (primary ? 2.5 : 2) * column + gutter
        ? 2
        : 1;
  // Keep the same native parent and keys when a fold, split or text-size
  // change crosses a breakpoint. Reparenting rows discards focused inputs.
  const available = Math.max(0, width - (columns - 1) * gutter);
  return (
    <Inline wrap align="start" gap="group" onLayout={onLayout}>
      {Children.map(items, (child, index) => {
        const ratio = primary && columns === 2 ? (index === 0 ? 0.6 : 0.4) : 1 / columns;
        return child == null ? null : (
          <View
            className="min-w-0"
            style={{ width: columns === 1 ? '100%' : Math.floor(available * ratio) }}
          >
            {child}
          </View>
        );
      })}
    </Inline>
  );
}
