import type { LucideIconComponent } from '@cherrystudio/app-icons';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import LockIcon from '@cherrystudio/app-icons/icons/lock';
import MinusIcon from '@cherrystudio/app-icons/icons/minus';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import { Button } from '@ui/components/button';
import { ScrollInteractionBoundary } from '@ui/components/scroll-interaction';
import { Section } from '@ui/components/section';
import {
  Sortable,
  type SortableAccessibilityLabels,
  useSortableScrollController,
} from '@ui/components/sortable';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { Inline, ContentStack } from '@ui/layout/content-stack';
import { ScrollView, type ScrollViewInstance, View } from 'react-native';

import { MessageActions } from '../actions';

const rowHeight = 52;

export type ActionEditorItem = {
  id: string;
  label: string;
  icon: LucideIconComponent;
  accessibilityLabels: Required<SortableAccessibilityLabels>;
  toggleLabel: string;
  toggleMenuLabel: string;
  onToggle: () => void;
};

type ActionGroup = {
  title: string;
  items: readonly ActionEditorItem[];
  onReorder: (fromIndex: number, toIndex: number) => void;
};

export type ActionEditorProps = {
  preview: { title: string; sample: string; emptyLabel: string };
  counter: string;
  pinned: ActionGroup & { emptyLabel: string };
  overflow: ActionGroup & {
    canPin: boolean;
    limitHint: string;
    locked?: { label: string; description: string; icon: LucideIconComponent; testID?: string };
  };
};

function Preview({
  counter,
  pinned,
  preview,
}: Pick<ActionEditorProps, 'counter' | 'pinned' | 'preview'>) {
  return (
    <Sortable.Chrome>
      <View className="gap-2.5 rounded-2xl border-continuous border border-border-subtle bg-card p-3.5">
        <Inline justify="between">
          <Typography.Description>{preview.title}</Typography.Description>
          <Typography.Description format="numeric">{counter}</Typography.Description>
        </Inline>
        <View className="gap-2 py-1">
          <View className="h-2 w-4/5 rounded-full bg-secondary" />
          <View className="h-2 w-1/2 rounded-full bg-secondary" />
        </View>
        <MessageActions>
          {pinned.items.length ? (
            pinned.items.map(({ id, icon: Icon }) => (
              <View className="p-1.5" key={id} testID={`toolbar-manage-preview-${id}`}>
                <Icon className="text-muted-foreground" size={15} />
              </View>
            ))
          ) : (
            <Typography.Caption fit="shrink">{preview.emptyLabel}</Typography.Caption>
          )}
          <View className="p-1.5">
            <Glyph icon={EllipsisIcon} size="message" tone="muted" />
          </View>
          <Typography.Caption align="right" fit="fill" format="numeric" tone="subtle">
            {preview.sample}
          </Typography.Caption>
        </MessageActions>
      </View>
    </Sortable.Chrome>
  );
}

function Group({
  zone,
  group,
  counter,
  emptyLabel,
  limitHint,
  locked,
  disabled = false,
}: {
  zone: 'pinned' | 'overflow';
  group: ActionGroup;
  counter?: string;
  emptyLabel?: string;
  disabled?: boolean;
  limitHint?: string;
  locked?: ActionEditorProps['overflow']['locked'];
}) {
  const { title, items, onReorder } = group;
  const isPinned = zone === 'pinned';

  return (
    <ContentStack gap="compact">
      <Sortable.Chrome>
        <View className="min-h-8 flex-row items-center justify-between px-3">
          <Typography.Description emphasis="medium">{title}</Typography.Description>
          {counter ? (
            <Typography.Description format="numeric">{counter}</Typography.Description>
          ) : null}
        </View>
      </Sortable.Chrome>
      <Sortable.Group
        estimatedItemHeight={rowHeight}
        groupId={zone}
        itemIds={items.map((item) => item.id)}
        onReorder={({ fromIndex, toIndex }) => onReorder(fromIndex, toIndex)}
      >
        <Section footer={disabled ? limitHint : undefined}>
          {!items.length && emptyLabel ? <Section.Item label={emptyLabel} /> : null}
          {items.map(
            (
              {
                id,
                icon: Icon,
                label,
                accessibilityLabels,
                toggleLabel,
                toggleMenuLabel,
                onToggle,
              },
              index,
            ) => (
              <Sortable.Item
                accessibilityLabels={accessibilityLabels}
                estimatedHeight={rowHeight}
                groupId={zone}
                groupSize={items.length}
                id={id}
                index={index}
                key={id}
                menuItems={[
                  ...(index > 0
                    ? [
                        {
                          id: 'move-to-top',
                          label: accessibilityLabels.moveToTop,
                          onPress: () => onReorder(index, 0),
                        },
                      ]
                    : []),
                  ...(disabled
                    ? []
                    : [
                        {
                          id: isPinned ? 'unpin' : 'pin',
                          label: toggleMenuLabel,
                          onPress: onToggle,
                        },
                      ]),
                ]}
                movable={items.length > 1}
              >
                <Section.Item
                  label={isPinned ? label : <Typography.Body tone="muted">{label}</Typography.Body>}
                  leading={
                    <Inline gap="control">
                      <Sortable.Exclusion>
                        <Button
                          accessibilityLabel={toggleLabel}
                          disabled={disabled}
                          haptic="selection"
                          icon={
                            isPinned ? (
                              <MinusIcon className="text-muted-foreground" size={14} />
                            ) : (
                              <PlusIcon className="text-primary" size={14} />
                            )
                          }
                          onPress={onToggle}
                          shape="pill"
                          size="xs"
                          testID={`toolbar-manage-${isPinned ? 'unpin' : 'pin'}-${id}`}
                          variant="secondary"
                        />
                      </Sortable.Exclusion>
                      <Icon
                        className={isPinned ? 'text-foreground' : 'text-muted-foreground'}
                        size={16}
                      />
                    </Inline>
                  }
                />
              </Sortable.Item>
            ),
          )}
          {locked ? (
            <Section.Item
              destructive
              description={locked.description}
              label={locked.label}
              leading={
                <Inline gap="control">
                  <View className="size-7 items-center justify-center">
                    <LockIcon className="text-foreground-tertiary" size={14} />
                  </View>
                  <locked.icon className="text-destructive" size={16} />
                </Inline>
              }
              testID={locked.testID}
            />
          ) : null}
        </Section>
      </Sortable.Group>
    </ContentStack>
  );
}

/** The owner supplies the ordered set. Both drag and accessible menus dispatch the same reorder. */
export function ActionEditor({ counter, pinned, overflow, preview }: ActionEditorProps) {
  const scroll = useSortableScrollController<ScrollViewInstance>();
  return (
    <Sortable.Root scrollController={scroll.controller}>
      {({ isDragging }) => (
        <ScrollInteractionBoundary>
          {(scrollHandlers) => (
            <ScrollView
              ref={scroll.setRef}
              onScroll={scroll.onScroll}
              scrollEventThrottle={16}
              {...scrollHandlers}
              scrollEnabled={!isDragging}
              showsVerticalScrollIndicator={false}
              contentContainerClassName="gap-5 px-4 pt-1 pb-6"
            >
              <Preview counter={counter} pinned={pinned} preview={preview} />
              <Group
                group={pinned}
                zone="pinned"
                counter={counter}
                emptyLabel={pinned.emptyLabel}
              />
              <Group
                group={overflow}
                zone="overflow"
                disabled={!overflow.canPin}
                limitHint={overflow.limitHint}
                locked={overflow.locked}
              />
            </ScrollView>
          )}
        </ScrollInteractionBoundary>
      )}
    </Sortable.Root>
  );
}
