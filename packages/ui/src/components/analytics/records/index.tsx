import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { LegendList, type LegendListProps, type LegendListRef } from '@legendapp/list/react-native';
import { type ReactNode, useMemo } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../../layout/content-stack';
import { layoutSpacing } from '../../../layout/spacing';
import { useResetScrollOnChange } from '../../../utils/use-reset-scroll-on-change';
import { PanelChevron } from '../../disclosure/disclosure-chevron';
import { TactilePressable } from '../../tactile-pressable';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';

type RecordsProps<T> = Pick<
  LegendListProps<T>,
  | 'extraData'
  | 'keyExtractor'
  | 'ListEmptyComponent'
  | 'ListHeaderComponent'
  | 'ListFooterComponent'
  | 'refreshing'
  | 'onRefresh'
  | 'onEndReached'
> & {
  data: readonly T[];
  identity: string | number;
  renderItem: NonNullable<LegendListProps<T>['renderItem']>;
};

function RecordSeparator() {
  return <View className="border-t border-border-subtle" />;
}

export function Records<T>({ identity, ...props }: RecordsProps<T>) {
  const ref = useResetScrollOnChange<LegendListRef>(identity);
  const { bottom } = useSafeAreaInsets();
  const content = useMemo(
    () => ({
      paddingHorizontal: layoutSpacing.sheetGutter,
      paddingBottom: bottom + layoutSpacing.listBottomPadding,
      flexGrow: 1,
    }),
    [bottom],
  );
  return (
    <LegendList
      {...props}
      ref={ref}
      recycleItems
      ItemSeparatorComponent={RecordSeparator}
      contentContainerStyle={content}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      onEndReachedThreshold={0.3}
    />
  );
}

export function RecordHeader({ children }: { children: ReactNode }) {
  return <View className="gap-3 pt-2 pb-3">{children}</View>;
}
export function RecordFooter({ children }: { children: ReactNode }) {
  return <View className="py-4">{children}</View>;
}

type RecordProps = {
  accessibilityLabel: string;
  title: string;
  subtitle: string;
  leading?: ReactNode;
  date: string;
  value: string;
  unit: string;
  summary: string;
  note?: string;
  onPress: () => void;
};

export function RecordRow({
  accessibilityLabel,
  onPress,
  title,
  subtitle,
  leading,
  date,
  value,
  unit,
  summary,
  note,
}: RecordProps) {
  return (
    <TactilePressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
    >
      <View className="flex-row items-start gap-3 py-4">
        {leading}
        <ContentStack gap="item" size="remaining">
          <ContentStack gap="detail">
            <Inline align="baseline" gap="item">
              <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={2}>
                {title}
              </Typography.Compact>
              <Text
                adjustsFontSizeToFit
                className="max-w-[45%] font-medium text-foreground text-xl tabular-nums"
                minimumFontScale={0.6}
                numberOfLines={1}
              >
                {value}
              </Text>
            </Inline>
            <Inline align="baseline" gap="item">
              <Typography.Caption fit="remaining" numberOfLines={1}>
                {subtitle}
              </Typography.Caption>
              <Text className="max-w-[45%] text-right text-muted-foreground text-xs">{unit}</Text>
            </Inline>
          </ContentStack>
          <Inline align="baseline" gap="item">
            <Typography.Caption fit="remaining" format="code">
              {date}
            </Typography.Caption>
            <Text className="max-w-[60%] shrink text-right text-muted-foreground text-xs tabular-nums">
              {summary}
            </Text>
          </Inline>
          {note ? <Typography.Caption>{note}</Typography.Caption> : null}
        </ContentStack>
        <View className="self-center">
          <Glyph icon={ChevronRightIcon} size="caption" tone="muted" />
        </View>
      </View>
    </TactilePressable>
  );
}

export function DisclosureRow({
  expanded,
  onPress,
  children,
}: {
  expanded: boolean;
  onPress: () => void;
  children: string;
}) {
  return (
    <TactilePressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      contentClassName="min-h-11 flex-row items-center justify-between gap-3"
      onPress={onPress}
    >
      <Typography.Compact emphasis="medium">{children}</Typography.Compact>
      <PanelChevron expanded={expanded} />
    </TactilePressable>
  );
}
