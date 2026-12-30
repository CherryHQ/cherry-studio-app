import { type ReactNode, useCallback, useState } from 'react';
import { ScrollView, type ScrollViewInstance, View } from 'react-native';

import { ContentStack } from '../../../layout/content-stack';
import { ScrollInteractionBoundary } from '../../scroll-interaction';
import { ScrollShadow } from '../../scroll-shadow';
import { Sortable, useSortableScrollController } from '../../sortable';

export type DisclosureFieldsProps = {
  children: ReactNode;
  /** Scrolls fields that are not sortable once they are taller than this. */
  maxHeight?: number;
  /** Used only for the first frame, until the actual content can be measured. */
  sortable?: {
    rowCount: number;
    summary?: boolean;
    form?: boolean;
    footer?: boolean;
  };
};

const MAX_DRAWER_SCROLL_HEIGHT = 420;

export function DisclosureFields({ children, maxHeight, sortable }: DisclosureFieldsProps) {
  const scroll = useSortableScrollController<ScrollViewInstance>();
  const [scrollContentHeight, setScrollContentHeight] = useState<number | null>(null);
  const updateScrollContentHeight = useCallback((height: number) => {
    const next = Math.ceil(height);
    if (next <= 0) return;
    setScrollContentHeight((previous) =>
      previous !== null && Math.abs(previous - next) <= 1 ? previous : next,
    );
  }, []);

  const estimatedHeight = Math.min(
    MAX_DRAWER_SCROLL_HEIGHT,
    (sortable?.summary ? 112 : 0) +
      (sortable?.form ? 180 : 0) +
      124 +
      (sortable?.rowCount ?? 0) * 68 +
      (sortable?.footer ? 48 : 0),
  );
  const resolvedContentHeight = scrollContentHeight ?? estimatedHeight;
  const boundedScrollHeight = Math.min(resolvedContentHeight, MAX_DRAWER_SCROLL_HEIGHT);

  const sections = (
    <ContentStack
      gap="item"
      onLayout={
        sortable ? (event) => updateScrollContentHeight(event.nativeEvent.layout.height) : undefined
      }
    >
      {children}
    </ContentStack>
  );

  if (!sortable && maxHeight !== undefined) {
    return (
      <ScrollInteractionBoundary>
        {(scrollHandlers) => (
          <ScrollShadow>
            <ScrollView
              {...scrollHandlers}
              alwaysBounceVertical={false}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              style={{ flexGrow: 0, maxHeight }}
            >
              {sections}
            </ScrollView>
          </ScrollShadow>
        )}
      </ScrollInteractionBoundary>
    );
  }

  return sortable ? (
    <View style={{ height: boundedScrollHeight }}>
      <Sortable.Root scrollController={scroll.controller}>
        {({ isDragging }) => (
          <ScrollInteractionBoundary>
            {(scrollHandlers) => (
              <ScrollView
                {...scrollHandlers}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled
                onContentSizeChange={(_width, height) => updateScrollContentHeight(height)}
                onScroll={scroll.onScroll}
                ref={scroll.setRef}
                scrollEnabled={!isDragging && resolvedContentHeight > MAX_DRAWER_SCROLL_HEIGHT}
                className="flex-1"
              >
                {sections}
              </ScrollView>
            )}
          </ScrollInteractionBoundary>
        )}
      </Sortable.Root>
    </View>
  ) : (
    sections
  );
}
