import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import {
  Image,
  type ImageSource,
  Section,
  Switch,
  type SwitchProps,
  Typography,
} from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { cn } from '@cherrystudio/ui/utils';
import { memo, type ReactNode, useState } from 'react';
import type { AccessibilityProps, ViewProps } from 'react-native';
import { StyleSheet, Text, View } from 'react-native';

import { SettingsGroupedSeparator } from './SettingsGroupedSeparator';

export type SettingsServiceRowProps = {
  accessibilityActions?: AccessibilityProps['accessibilityActions'];
  accessibilityLabel?: string;
  accessibilityState?: AccessibilityProps['accessibilityState'];
  /** Custom leading visual; takes precedence over `imageSource` when provided. */
  avatar?: ReactNode;
  disabled?: boolean;
  enabledSwitch?: SwitchProps;
  id: string;
  hideSeparator?: boolean;
  imageSource?: ImageSource | number;
  locked?: boolean;
  name: string;
  /** Inert content beside the name; include its meaning in `accessibilityLabel`. */
  nameAccessory?: ReactNode;
  onAccessibilityAction?: ViewProps['onAccessibilityAction'];
  onPress?: () => void;
  onPressedChange?: (id: string, isPressed: boolean) => void;
  /** Draws {@link SettingsGroupedSeparator} above the row. */
  showSeparator?: boolean;
  showChevron?: boolean;
  statusLabel?: string;
  statusTone?: 'danger' | 'default' | 'success';
  subtitle?: string;
  testID?: string;
  trailingAction?: ReactNode;
};

export const SettingsServiceRow = memo(function SettingsServiceRow({
  accessibilityActions,
  accessibilityLabel,
  accessibilityState,
  avatar,
  disabled = false,
  enabledSwitch,
  hideSeparator = false,
  id,
  imageSource,
  locked,
  name,
  nameAccessory,
  onAccessibilityAction,
  onPress,
  onPressedChange,
  showSeparator = false,
  showChevron = true,
  statusLabel,
  statusTone = 'default',
  subtitle,
  testID,
  trailingAction,
}: SettingsServiceRowProps) {
  const spokenLabel =
    accessibilityLabel ?? [name, statusLabel, subtitle].filter(Boolean).join(', ');
  const [isPressed, setIsPressed] = useState(false);

  return (
    <View>
      {showSeparator ? <SettingsGroupedSeparator hidden={hideSeparator || isPressed} /> : null}
      <Section.Item
        accessibilityActions={accessibilityActions}
        accessibilityLabel={spokenLabel}
        accessibilityState={accessibilityState}
        disabled={disabled}
        description={
          subtitle ? (
            <Typography.Compact tone="subtle" numberOfLines={1}>
              {subtitle}
            </Typography.Compact>
          ) : undefined
        }
        label={
          <View className="min-w-0 flex-row items-center gap-2">
            <Text className="min-w-0 shrink text-base text-foreground" numberOfLines={1}>
              {name}
            </Text>
            {nameAccessory}
          </View>
        }
        leading={
          avatar ??
          (imageSource ? (
            <Image
              cachePolicy="memory-disk"
              className="size-5"
              contentFit="contain"
              recyclingKey={id}
              source={imageSource}
            />
          ) : null)
        }
        locked={locked}
        onAccessibilityAction={onAccessibilityAction}
        onPress={onPress}
        onPressIn={() => {
          setIsPressed(true);
          onPressedChange?.(id, true);
        }}
        onPressOut={() => {
          setIsPressed(false);
          onPressedChange?.(id, false);
        }}
        showChevron={false}
        testID={testID}
        trailing={
          statusLabel || enabledSwitch || trailingAction || (onPress && showChevron) ? (
            <Inline gap="compact">
              {statusLabel && statusTone === 'success' ? (
                <View className="shrink-0 items-center justify-center rounded-lg border border-success-border bg-success-subtle px-1.5 py-0.5">
                  <Text
                    className="font-medium text-success-subtle-foreground text-xs"
                    numberOfLines={1}
                    style={styles.statusLabel}
                  >
                    {statusLabel}
                  </Text>
                </View>
              ) : statusLabel ? (
                <Text
                  className={cn(
                    'shrink-0 text-xs',
                    statusTone === 'danger' ? 'text-error' : 'text-foreground',
                  )}
                  numberOfLines={1}
                >
                  {statusLabel}
                </Text>
              ) : null}
              {enabledSwitch ? <Switch {...enabledSwitch} /> : null}
              {trailingAction}
              {onPress && showChevron ? (
                <ChevronRightIcon className="size-5 text-muted-foreground" />
              ) : null}
            </Inline>
          ) : undefined
        }
      />
    </View>
  );
});

const styles = StyleSheet.create({
  statusLabel: {
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
});
