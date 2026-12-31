import type { LegendListRef } from '@legendapp/list/react-native';
import {
  ScrollInteractionBoundary,
  type ScrollInteractionHandlers,
} from '@ui/components/scroll-interaction';
import {
  Sortable,
  type SortableGroupProps,
  useSortableScrollController,
} from '@ui/components/sortable';
import type { ReactNode } from 'react';

export type Ordering = {
  groups: readonly Pick<SortableGroupProps, 'groupId' | 'itemIds'>[];
  onReorder: (groupId: string, fromIndex: number, toIndex: number) => void;
};

type ScrollBinding = {
  isDragging: boolean;
  handlers: ScrollInteractionHandlers;
  scroll: ReturnType<typeof useSortableScrollController<LegendListRef>>;
};

/** List scrolling and the drag overlay must use the same controller and item estimate. */
export function OrderedRows({
  children,
  ordering,
  estimatedHeight,
  testID,
}: {
  children: (binding: ScrollBinding) => ReactNode;
  ordering?: Ordering;
  estimatedHeight: number;
  testID?: string;
}) {
  const scroll = useSortableScrollController<LegendListRef>();
  return (
    <Sortable.Root scrollController={scroll.controller} testID={testID}>
      {({ isDragging }) => (
        <ScrollInteractionBoundary>
          {(scrollHandlers) => (
            <>
              {ordering
                ? ordering.groups.map((group) =>
                    group.itemIds.length ? (
                      <Sortable.Group
                        estimatedItemHeight={estimatedHeight}
                        groupId={group.groupId}
                        itemIds={group.itemIds}
                        key={group.groupId}
                        onReorder={({ fromIndex, groupId, toIndex }) =>
                          ordering.onReorder(groupId, fromIndex, toIndex)
                        }
                      />
                    ) : null,
                  )
                : null}

              {children({ handlers: scrollHandlers, scroll, isDragging })}
            </>
          )}
        </ScrollInteractionBoundary>
      )}
    </Sortable.Root>
  );
}
