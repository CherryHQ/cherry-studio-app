import TrashIcon from '@cherrystudio/app-icons/icons/trash-2';
import { Spinner } from '@cherrystudio/ui/components';
import { pressMotion } from '@cherrystudio/ui/motion';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Pressable } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useResolveClassNames, useUniwind } from 'uniwind';

import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { appSidebar } from '@/frontend/utils/constants';

import { useSidebarActions } from '../context';
import { useDockMetrics } from '../hooks/useDockMetrics';
import { useSidebarDestination } from '../hooks/useSidebarDestination';
import { useSidebarSelection, useSidebarSelectionSnapshot } from '../SidebarSelectionProvider';
import { SidebarProfileButton } from './SidebarProfileButton';

const selectionPillClassName =
  'items-center justify-center overflow-hidden rounded-full border border-border bg-card dark:bg-sidebar-accent';
const pressedPillStyle = { opacity: 0.6, transform: [{ scale: pressMotion.subtleScale }] };

// Floats over the session list while the body owns enough bottom padding to
// keep its final row reachable.
export function SidebarFooter({
  covered,
  dockHeight,
  onDockHeightChange,
}: {
  covered: boolean;
  dockHeight: number;
  onDockHeightChange: (height: number) => void;
}) {
  const { t } = useTranslation();
  const { bottomPadding, insetEnd, insetStart } = useDockMetrics();
  const { theme } = useUniwind();
  const surfaceColor = useThemeColor(theme === 'dark' ? 'sidebar' : 'background');
  const { backgroundColor: transparentSurfaceColor } = useResolveClassNames(
    theme === 'dark' ? 'bg-sidebar/0' : 'bg-background/0',
  );
  // iOS needs the surface RGB at zero alpha to avoid interpolating through black.
  const fadeStartColor =
    Platform.OS === 'ios' ? (transparentSurfaceColor ?? 'transparent') : 'transparent';
  const fadeHeight = appSidebar.headerGapY * 2;
  const backgroundHeight = bottomPadding + dockHeight + fadeHeight;
  const { openSettings } = useSidebarActions('SidebarFooter');
  const selection = useSidebarSelection();
  const { progress } = selection;
  const isSelecting = useSidebarSelectionSnapshot((state) => state.isSelecting);
  const isDeleting = useSidebarSelectionSnapshot((state) => state.isDeleting);
  const selectedCount = useSidebarSelectionSnapshot((state) => state.selectedIds.size);
  const deleteDisabled = isDeleting || !selectedCount;
  const normalStyle = useAnimatedStyle(() => ({
    opacity: 1 - progress.get(),
    transform: [{ translateY: -8 * progress.get() }],
  }));
  const selectionStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: 8 * (1 - progress.get()) }],
  }));
  const layout = useOptionalNavigationShellLayout();

  if (layout?.shellMode === 'wide-rail' && !isSelecting) {
    return null;
  }

  return (
    <View
      className="absolute right-0 bottom-0 left-0"
      pointerEvents="box-none"
      style={{
        paddingBottom: bottomPadding,
        paddingEnd: insetEnd,
        paddingStart: insetStart,
        zIndex: 2,
      }}
    >
      {/* Tint the profile row through the bottom safe area, with a soft leading edge above it. */}
      <View
        className="absolute right-0 bottom-0 left-0"
        pointerEvents="none"
        style={{ height: backgroundHeight }}
      >
        <LinearGradient
          colors={[fadeStartColor, surfaceColor, surfaceColor]}
          locations={[0, fadeHeight / backgroundHeight, 1]}
          style={StyleSheet.absoluteFill}
        />
      </View>
      <View onLayout={(event) => onDockHeightChange(event.nativeEvent.layout.height)}>
        <Animated.View
          accessibilityElementsHidden={isSelecting}
          className="flex-row items-center"
          importantForAccessibility={isSelecting ? 'no-hide-descendants' : 'auto'}
          pointerEvents={isSelecting ? 'none' : 'auto'}
          style={normalStyle}
        >
          <SidebarFooterProfile
            disabled={covered || isSelecting || isDeleting}
            onPress={openSettings}
          />
        </Animated.View>
        <Animated.View
          accessibilityElementsHidden={!isSelecting}
          className="absolute inset-0 flex-row items-center justify-between gap-2"
          importantForAccessibility={isSelecting ? 'auto' : 'no-hide-descendants'}
          pointerEvents={isSelecting ? 'auto' : 'none'}
          style={selectionStyle}
        >
          <Pressable
            accessibilityLabel={t('common.cancel')}
            accessibilityRole="button"
            accessibilityState={{ disabled: isDeleting }}
            className={selectionPillClassName}
            disabled={isDeleting}
            onPress={selection.exit}
            style={({ pressed }) => ({
              height: appSidebar.dockHeight,
              paddingHorizontal: 20,
              ...(isDeleting ? { opacity: 0.4 } : pressed ? pressedPillStyle : undefined),
            })}
            testID="sidebar-cancel-selection"
          >
            <Text className="font-medium text-[15px] text-sidebar-foreground">
              {t('common.cancel')}
            </Text>
          </Pressable>
          <Pressable
            accessibilityLabel={
              isDeleting
                ? t('session.selection.deleting')
                : t('session.selection.deleteAction', { count: selectedCount })
            }
            accessibilityRole="button"
            accessibilityState={{ busy: isDeleting, disabled: deleteDisabled }}
            className={selectionPillClassName}
            disabled={deleteDisabled}
            onPress={selection.requestDelete}
            style={({ pressed }) => ({
              height: appSidebar.dockHeight,
              width: appSidebar.dockHeight,
              ...(pressed && !deleteDisabled ? pressedPillStyle : undefined),
            })}
            testID="sidebar-delete-selected"
          >
            {isDeleting ? (
              <Spinner size="sm" />
            ) : (
              <TrashIcon
                className={selectedCount ? 'size-5 text-error' : 'size-5 text-muted-foreground'}
              />
            )}
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}

function SidebarFooterProfile({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const selected = useSidebarDestination() === 'settings';
  return <SidebarProfileButton disabled={disabled} onPress={onPress} selected={selected} />;
}
