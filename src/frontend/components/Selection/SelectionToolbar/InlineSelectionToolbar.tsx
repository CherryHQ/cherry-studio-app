import { TactilePressable, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useHideFloatingDock } from '@/frontend/appShell/navigationShell/state';

import { selectionToolbarGap } from '../selectionToolbarLayout';
import type { SelectionToolbarProps } from './types';

/** Floating batch actions drawn by the app: Android's bar, and iOS where no native toolbar exists. */
export function InlineSelectionToolbar({
  actions,
  allSelected,
  isPending,
  onDelete,
  onToggleAll,
  selectedCount,
  selectableCount,
}: SelectionToolbarProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  useHideFloatingDock(true);
  const isDeleteDisabled = selectedCount === 0 || isPending;
  const selectionLabel = t(
    allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll',
  );
  const isToggleAllDisabled = isPending || selectableCount === 0;

  return (
    <Animated.View
      entering={FadeInDown.duration(180)}
      exiting={FadeOutDown.duration(140)}
      pointerEvents="box-none"
      className="absolute inset-x-0 bottom-0 z-20 px-3"
      style={{
        paddingTop: selectionToolbarGap,
        paddingBottom: Math.max(insets.bottom - 2, selectionToolbarGap),
      }}
    >
      <View
        className="absolute inset-x-0 bottom-0 bg-background/85"
        pointerEvents="none"
        style={{ top: selectionToolbarGap }}
      />
      <Inline gap="compact" justify="between" testID="selection-toolbar">
        <TactilePressable
          accessibilityLabel={selectionLabel}
          accessibilityRole="button"
          accessibilityState={{ disabled: isToggleAllDisabled }}
          className="min-w-0 shrink active:opacity-60 disabled:opacity-35"
          contentClassName="items-center justify-center rounded-full border border-border bg-field px-4 py-3 android:shadow-lg"
          disabled={isToggleAllDisabled}
          onPress={onToggleAll}
        >
          <Typography.Compact emphasis="medium" numberOfLines={1}>
            {selectionLabel}
          </Typography.Compact>
        </TactilePressable>

        {actions?.map((action) => (
          <TactilePressable
            accessibilityLabel={action.label}
            accessibilityRole="button"
            accessibilityState={{ disabled: isDeleteDisabled || action.disabled }}
            className="min-w-0 shrink active:opacity-60 disabled:opacity-35"
            contentClassName="items-center justify-center rounded-full border border-border bg-field px-4 py-3 android:shadow-lg"
            disabled={isDeleteDisabled || action.disabled}
            key={action.id}
            onPress={action.onPress}
            testID={`selection-${action.id}`}
          >
            <Typography.Compact emphasis="medium" numberOfLines={1}>
              {action.label}
            </Typography.Compact>
          </TactilePressable>
        ))}

        <TactilePressable
          accessibilityLabel={t('common.delete')}
          accessibilityRole="button"
          className="min-w-0 shrink active:opacity-60 disabled:opacity-35"
          contentClassName="items-center justify-center rounded-full border border-border bg-field px-4 py-3 android:shadow-lg"
          disabled={isDeleteDisabled}
          onPress={onDelete}
        >
          <Typography.Compact emphasis="medium" tone="destructive" numberOfLines={1}>
            {t('common.delete')}
          </Typography.Compact>
        </TactilePressable>
      </Inline>
    </Animated.View>
  );
}
