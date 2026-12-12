import { TactilePressable } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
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
      style={[
        styles.container,
        { paddingBottom: Math.max(insets.bottom - 2, selectionToolbarGap) },
      ]}
    >
      <View className="bg-background/85" pointerEvents="none" style={styles.backdrop} />
      <View
        className="flex-row justify-between gap-2"
        style={styles.controls}
        testID="selection-toolbar"
      >
        <TactilePressable
          accessibilityLabel={selectionLabel}
          accessibilityRole="button"
          accessibilityState={{ disabled: isToggleAllDisabled }}
          className="min-w-0 shrink active:opacity-60 disabled:opacity-35"
          contentClassName="items-center justify-center rounded-full border border-border bg-field px-4 py-3 android:shadow-lg"
          disabled={isToggleAllDisabled}
          onPress={onToggleAll}
        >
          <Text className="font-medium text-foreground text-sm" numberOfLines={1}>
            {selectionLabel}
          </Text>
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
            <Text className="font-medium text-foreground text-sm" numberOfLines={1}>
              {action.label}
            </Text>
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
          <Text className="font-medium text-destructive text-sm" numberOfLines={1}>
            {t('common.delete')}
          </Text>
        </TactilePressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: selectionToolbarGap,
  },
  container: {
    bottom: 0,
    left: 0,
    paddingHorizontal: 12,
    paddingTop: selectionToolbarGap,
    position: 'absolute',
    right: 0,
    zIndex: 20,
  },
  controls: {
    alignItems: 'center',
  },
});
