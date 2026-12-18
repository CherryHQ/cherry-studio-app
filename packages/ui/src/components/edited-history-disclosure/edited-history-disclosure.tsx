import { type ReactNode, useState } from 'react';
import { Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { cn } from '../../utils';
import { BackgroundPressExclusion } from '../background-press';
import { DisclosureChevron, DisclosureContent } from '../disclosure';
import { TactilePressable } from '../tactile-pressable';

export type EditedHistoryRevision = Readonly<{
  id: string;
  text: string;
  label?: string;
  timestampLabel?: string;
  action?: ReactNode;
}>;

export type EditedHistoryDisclosureProps = {
  /** Subtle trigger copy shown at rest (e.g. "Edited"). */
  label: string;
  /** Heading inside the expanded history panel (e.g. "Previous edits"). */
  title: string;
  /** Prior revisions; renders nothing when empty (Rest = Silent). */
  revisions: readonly EditedHistoryRevision[];
  /** Horizontal alignment matching the owning message bubble. */
  align?: 'start' | 'end';
  /** Controlled expanded state. */
  expanded?: boolean;
  /** Uncontrolled initial expanded state. */
  defaultExpanded?: boolean;
  /** Notifies the host before/on toggle (e.g. to preserve list reading position). */
  onExpandedChange?: (expanded: boolean) => void;
  /** Optional localized accessibility hint for the toggle control. */
  accessibilityHint?: string;
  testID?: string;
  triggerTestID?: string;
  contentTestID?: string;
};

/**
 * Quiet monochrome `Edited` cue beneath an in-place edited message that expands
 * to inspect prior text revisions without chrome noise at rest.
 */
export function EditedHistoryDisclosure({
  label,
  title,
  revisions,
  align = 'end',
  expanded,
  defaultExpanded = false,
  onExpandedChange,
  accessibilityHint,
  testID,
  triggerTestID,
  contentTestID,
}: EditedHistoryDisclosureProps) {
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(defaultExpanded);
  if (revisions.length === 0) {
    return null;
  }

  const isExpanded = expanded ?? uncontrolledExpanded;
  const alignmentClass = align === 'end' ? 'items-end' : 'items-start';

  const handleToggle = () => {
    const next = !isExpanded;
    haptics.selection();
    if (expanded === undefined) {
      setUncontrolledExpanded(next);
    }
    onExpandedChange?.(next);
  };

  return (
    <BackgroundPressExclusion>
      <View className={cn('w-full', alignmentClass)} testID={testID}>
        <TactilePressable
          accessibilityHint={accessibilityHint}
          accessibilityLabel={label}
          accessibilityRole="button"
          accessibilityState={{ expanded: isExpanded }}
          hitSlop={8}
          onPress={handleToggle}
          testID={triggerTestID ?? (testID ? `${testID}-trigger` : undefined)}
        >
          {({ pressed }) => (
            <View
              collapsable={false}
              className={cn(
                'min-h-7 flex-row items-center gap-1 rounded-full px-1.5 py-0.5',
                pressed && 'bg-secondary',
              )}
            >
              <Text className="text-xs text-muted-foreground">{label}</Text>
              <DisclosureChevron
                className="size-3 shrink-0 text-muted-foreground"
                expanded={isExpanded}
              />
            </View>
          )}
        </TactilePressable>
        <View className="w-full">
          <DisclosureContent
            animateOnMount={false}
            testID={contentTestID ?? (testID ? `${testID}-content` : undefined)}
          >
            {isExpanded ? (
              <View className={cn('w-full pt-1.5', alignmentClass)}>
                <View className="w-[88%] gap-2 rounded-2xl border border-border-subtle bg-card px-3 py-2.5">
                  <Text className="text-xs font-medium text-muted-foreground">{title}</Text>
                  {revisions.map((revision, index) => (
                    <View
                      className={cn('gap-1', index > 0 && 'border-t border-border-subtle pt-2')}
                      key={revision.id}
                    >
                      {revision.label || revision.timestampLabel ? (
                        <View className="flex-row items-center justify-between gap-2">
                          {revision.label ? (
                            <Text className="text-xs text-muted-foreground">{revision.label}</Text>
                          ) : null}
                          {revision.timestampLabel ? (
                            <Text className="font-mono text-xs text-muted-foreground tabular-nums">
                              {revision.timestampLabel}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}
                      <Text className="text-sm text-muted-foreground" selectable>
                        {revision.text}
                      </Text>
                      {revision.action}
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
          </DisclosureContent>
        </View>
      </View>
    </BackgroundPressExclusion>
  );
}
