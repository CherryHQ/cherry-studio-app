import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { INLINE_SCROLL_INSETS } from '@ui/layout/spacing';
import { type ReactNode, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

type CardPreviewProps = {
  accessibilityLabel?: string;
  detail?: { key?: string; label: string; layout: 'inset' | 'separate'; render: () => ReactNode };
  text: string;
  format?: 'summary' | 'code';
  testID?: string;
};

/** Reset expansion when the request identity changes. Defer potentially expensive details until opened. */
export function CardPreview({
  accessibilityLabel,
  detail,
  text,
  format,
  testID,
}: CardPreviewProps) {
  const detailKey = detail?.key;
  const [expandState, setExpandState] = useState<{ expanded: boolean; key?: string }>({
    expanded: false,
    key: detailKey,
  });
  const expanded = Boolean(detail) && expandState.key === detailKey && expandState.expanded;
  const isCode = format === 'code';

  if (!detail) {
    return (
      <View
        accessibilityLabel={accessibilityLabel ?? text}
        accessibilityRole="text"
        className="shrink-0 flex-row items-center justify-between gap-2.5 rounded-xl bg-code-block px-3 py-2.5"
        testID={testID}
      >
        <Text
          className={
            isCode
              ? 'min-w-0 flex-1 font-mono text-foreground text-xs'
              : 'min-w-0 flex-1 text-foreground text-xs'
          }
          numberOfLines={isCode ? 2 : 1}
        >
          {text}
        </Text>
      </View>
    );
  }

  const isBlocks = detail.layout === 'inset';
  const toggleButton = (
    <TactilePressable
      accessibilityHint={detail.label}
      accessibilityLabel={accessibilityLabel ?? text}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      contentClassName="flex-row items-center justify-between gap-2.5 px-3 py-2.5"
      className={`shrink-0 active:opacity-80 ${isBlocks ? '' : 'rounded-xl bg-code-block'}`}
      onPress={() =>
        setExpandState((current) => ({
          expanded: !(current.key === detailKey && current.expanded),
          key: detailKey,
        }))
      }
      testID={testID}
    >
      <Text
        className={
          expanded
            ? 'min-w-0 flex-1 font-medium text-muted-foreground text-xs'
            : isCode
              ? 'min-w-0 flex-1 font-mono text-foreground text-xs'
              : 'min-w-0 flex-1 text-foreground text-xs'
        }
        numberOfLines={expanded ? 1 : isCode ? 2 : 1}
      >
        {expanded ? detail.label : text}
      </Text>
      {expanded ? (
        <ChevronUpIcon className="size-3.5 shrink-0 text-foreground-tertiary" />
      ) : (
        <ChevronDownIcon className="size-3.5 shrink-0 text-foreground-tertiary" />
      )}
    </TactilePressable>
  );

  return (
    <View className={isBlocks ? 'min-h-0 shrink rounded-xl bg-code-block' : 'min-h-0 shrink gap-2'}>
      {toggleButton}
      {expanded ? (
        <ScrollView
          className="min-h-0 max-h-56 shrink"
          contentContainerClassName={isBlocks ? 'gap-3 pb-3' : 'gap-3 pt-1'}
          contentContainerStyle={INLINE_SCROLL_INSETS.content}
          nestedScrollEnabled
          showsVerticalScrollIndicator
          style={isBlocks ? undefined : INLINE_SCROLL_INSETS.viewport}
          testID="interaction-dock-inline-detail"
        >
          {detail.render()}
        </ScrollView>
      ) : null}
    </View>
  );
}
