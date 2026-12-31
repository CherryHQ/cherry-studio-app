import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { Button } from '@ui/components/button';
import { SelectField } from '@ui/components/select-field';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { PageContainer } from '@ui/layout/page-container';
import { layoutSpacing } from '@ui/layout/spacing';
import type { ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type PageProps = { topInset?: number; children: ReactNode; testID?: string };
export function Page({ topInset = 0, children, testID }: PageProps) {
  return (
    <View
      className="flex-1"
      style={topInset > 0 ? { paddingTop: topInset } : undefined}
      testID={testID}
    >
      {children}
    </View>
  );
}
export function Controls({ children }: { children: ReactNode }) {
  return <PageContainer className="pb-3">{children}</PageContainer>;
}
export function Content({
  children,
  refreshing,
  onRefresh,
}: {
  children: ReactNode;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { bottom } = useSafeAreaInsets();
  return (
    <ScrollView
      contentContainerStyle={{
        paddingHorizontal: layoutSpacing.pageGutter,
        paddingBottom: bottom + layoutSpacing.listBottomPadding,
        gap: layoutSpacing.sectionGap,
      }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      {children}
    </ScrollView>
  );
}
export function Calendar({ children }: { children: ReactNode }) {
  return <ScrollView contentContainerClassName="gap-4 px-4 pb-4">{children}</ScrollView>;
}

type Shift = { label: string; disabled: boolean; onPress: () => void };
type PeriodProps = {
  accessibilityLabel: string;
  label: string;
  range: string;
  onPress: () => void;
  testID?: string;
  shift?: { previous: Shift; next: Shift };
};
export function Period({ accessibilityLabel, label, range, onPress, testID, shift }: PeriodProps) {
  return (
    <View className="min-h-14 flex-row items-center justify-between gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2"
        onPress={onPress}
        testID={testID}
      >
        <Typography.Caption emphasis="medium" tone="default">
          {label}
        </Typography.Caption>
        <Typography.Caption fit="shrink">{range}</Typography.Caption>
        <Glyph icon={ChevronDownIcon} size="caption" tone="muted" />
      </Pressable>
      {shift ? (
        <View className="min-h-11 flex-row items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            icon={<ChevronLeftIcon />}
            accessibilityLabel={shift.previous.label}
            disabled={shift.previous.disabled}
            onPress={shift.previous.onPress}
          />
          <Button
            size="xs"
            variant="ghost"
            icon={<ChevronRightIcon />}
            accessibilityLabel={shift.next.label}
            disabled={shift.next.disabled}
            onPress={shift.next.onPress}
          />
        </View>
      ) : null}
    </View>
  );
}

type FilterProps = {
  value: string;
  accessibilityLabel: string;
  expanded: boolean;
  selected: boolean;
  compact?: boolean;
  children?: ReactNode;
  testID?: string;
  onPress: () => void;
};

export function Filter({
  value,
  accessibilityLabel,
  expanded,
  selected,
  compact,
  children,
  testID,
  onPress,
}: FilterProps) {
  return (
    <View className={compact ? 'min-w-0 max-w-[40%] shrink' : 'min-w-0 flex-1'}>
      <SelectField
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded, selected }}
        className="min-h-11 border-0 bg-transparent px-0 py-1"
        onPress={onPress}
        testID={testID}
      >
        {children}
        <SelectField.ValueText
          className="text-left font-medium text-sm"
          ellipsizeMode="middle"
          numberOfLines={1}
        >
          {value}
        </SelectField.ValueText>
        <Glyph icon={ChevronDownIcon} size="caption" tone="muted" fixed />
      </SelectField>
    </View>
  );
}

export function FilterNotice({ children, hint }: { children: string; hint?: boolean }) {
  return (
    <Text
      className={
        hint
          ? 'px-6 py-3 text-muted-foreground text-xs'
          : 'py-4 text-center text-muted-foreground text-sm'
      }
    >
      {children}
    </Text>
  );
}
export function FooterValue({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-3 border-t border-border-subtle px-1 pt-4">
      <Typography.Caption>{label}</Typography.Caption>
      <Typography.Compact emphasis="medium">{value}</Typography.Compact>
    </View>
  );
}
