import Settings2Icon from '@cherrystudio/app-icons/icons/settings-2';
import { ComposerActionDot } from '@ui/components/composer/components/composer-accessories';
import { Glyph } from '@ui/components/typography/glyph';
import { type LabelMeasurement, ToolbarLabel } from '@ui/components/typography/toolbar-label';
import { Pressable, Text, View } from 'react-native';

const sizes = {
  panel:
    'h-9 shrink-0 flex-row items-center gap-1.5 rounded-full bg-secondary px-3 active:opacity-70',
  summary:
    'h-8 shrink-0 flex-row items-center gap-1.5 rounded-full bg-secondary px-2.5 active:opacity-70',
  icon: 'size-8 shrink-0 items-center justify-center rounded-full bg-secondary active:opacity-70',
};

/** Keep the full accessible name when space only permits an icon. */
export function ParameterTrigger({
  accessibilityLabel,
  summary,
  invalid,
  active,
  onMeasure,
  onPress,
  variant,
  testID,
  invalidTestID,
}: {
  accessibilityLabel: string;
  summary?: string;
  invalid: boolean;
  active?: boolean;
  onMeasure?: (value: LabelMeasurement) => void;
  onPress: () => void;
  variant: keyof typeof sizes;
  testID?: string;
  invalidTestID?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      className={sizes[variant]}
      hitSlop={variant === 'panel' ? undefined : 6}
      onPress={onPress}
      testID={testID}
    >
      <Glyph icon={Settings2Icon} size="caption" fixed />
      {summary && variant === 'panel' ? (
        <Text className="max-w-28 font-medium text-foreground text-xs" numberOfLines={1}>
          {summary}
        </Text>
      ) : null}
      {summary && variant === 'summary' ? <ToolbarLabel.Detail label={summary} /> : null}
      {summary && onMeasure ? (
        <ToolbarLabel.Measure label={summary} onMeasure={onMeasure} role="detail" />
      ) : null}
      {invalid ? (
        variant === 'icon' ? (
          <ComposerActionDot tone="error" testID={invalidTestID} />
        ) : (
          <View className="size-1.5 shrink-0 rounded-full bg-destructive" testID={invalidTestID} />
        )
      ) : active && variant === 'icon' ? (
        <ComposerActionDot tone="active" />
      ) : null}
    </Pressable>
  );
}
