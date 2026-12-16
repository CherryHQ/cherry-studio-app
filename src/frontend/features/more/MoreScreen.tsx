import SettingsIcon from '@cherrystudio/app-icons/icons/settings';
import { ScrollInteractionBoundary } from '@cherrystudio/ui/components';
import { type Href, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RouteHeader } from '@/frontend/appShell/header';
import { isAcross, useFoldRegion, useWindowClass } from '@/frontend/appShell/layout';
import {
  getNavHref,
  getNavTitleKey,
  MAX_MIDDLE_TABS,
  type MoreModuleId,
  NavCardBadge,
  resolveMoreModules,
  useNavigationShellInteraction,
  useNavigationShellLayout,
  usePinDragGesture,
  useRootNavigationDockClearance,
  VERTICAL_RAIL_WIDTH,
} from '@/frontend/appShell/navigationShell';
import { useLayoutWidth } from '@/frontend/hooks/useLayoutWidth';

const THREE_COLUMN_MIN_CONTENT_WIDTH = 560;

/** Resolves 2- or 3-column grid layout from actual host width, fold posture, and font scale. */
export function resolveMoreGridColumns({
  containerWidth,
  fontScale,
  hasVerticalFold,
  horizontalPadding,
  isWideWindow,
}: {
  containerWidth: number;
  fontScale: number;
  hasVerticalFold: boolean;
  horizontalPadding: number;
  isWideWindow: boolean;
}): 2 | 3 {
  if (hasVerticalFold) return 2;
  if (containerWidth > 0) {
    const effectiveWidth = (containerWidth - horizontalPadding) / Math.max(1, fontScale);
    return effectiveWidth >= THREE_COLUMN_MIN_CONTENT_WIDTH ? 3 : 2;
  }
  return isWideWindow ? 3 : 2;
}

function chunkItems<T>(items: readonly T[], columns: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += columns) {
    rows.push(items.slice(i, i + columns));
  }
  return rows;
}

function getMoreCardClassName(isArmed?: boolean, isDragged?: boolean): string {
  const stateClass = isDragged
    ? 'bg-secondary/40 border-border-strong border-dashed opacity-35'
    : isArmed
      ? 'bg-popover border-border-selected scale-[0.98] shadow-md'
      : 'bg-card border-border-subtle active:scale-[0.98] active:opacity-85';
  return `min-h-[116px] w-full flex-1 flex-col items-start justify-between rounded-3xl border p-4 ${stateClass}`;
}

function MoreModuleCardBody({ id, label }: { id: MoreModuleId; label: string }) {
  return (
    <>
      <Text className="text-foreground w-full text-base leading-snug font-medium" numberOfLines={2}>
        {label}
      </Text>
      {/* Compensate for the 24x24 viewBox inner margin so the glyph's left edge aligns with the title. */}
      <View className="-ml-0.5">
        <NavCardBadge id={id} size={24} />
      </View>
    </>
  );
}

function DraggableMoreModuleCard({
  id,
  isArmed,
  isDragged,
  onArmedChange,
  onPress,
}: {
  id: MoreModuleId;
  isArmed: boolean;
  isDragged: boolean;
  onArmedChange: (id: MoreModuleId, armed: boolean) => void;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const label = t(getNavTitleKey(id));
  const handleArmedChange = useCallback(
    (armed: boolean) => onArmedChange(id, armed),
    [id, onArmedChange],
  );
  const gesture = usePinDragGesture(id, 'more', { onArmedChange: handleArmedChange });

  return (
    <GestureDetector gesture={gesture}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        className={getMoreCardClassName(isArmed, isDragged)}
        onPress={onPress}
        style={styles.card}
        testID={`more-module-card-${id}`}
      >
        <MoreModuleCardBody id={id} label={label} />
      </Pressable>
    </GestureDetector>
  );
}

/** Hub for secondary functional modules that are not pinned onto the bottom floating dock. */
export function MoreScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const { onLayout, width: containerWidth } = useLayoutWidth();
  const windowClass = useWindowClass();
  const fold = useFoldRegion();
  const dockClearance = useRootNavigationDockClearance();
  const { pinnedTabs, shellMode } = useNavigationShellLayout();
  const { dragState } = useNavigationShellInteraction();
  const [armedCardId, setArmedCardId] = useState<MoreModuleId | null>(null);

  const handleCardArmedChange = useCallback((id: MoreModuleId, armed: boolean) => {
    setArmedCardId((current) => (armed ? id : current === id ? null : current));
  }, []);

  const modules = useMemo(() => resolveMoreModules(pinnedTabs), [pinnedTabs]);
  const trailingInset =
    shellMode === 'vertical-rail' ? Math.max(insets.right, VERTICAL_RAIL_WIDTH) : insets.right;
  const paddingLeft = insets.left + 16;
  const paddingRight = trailingInset + 16;
  const columns = resolveMoreGridColumns({
    containerWidth,
    fontScale,
    hasVerticalFold: Boolean(fold && !isAcross(fold)),
    horizontalPadding: paddingLeft + paddingRight,
    isWideWindow: windowClass === 'wide',
  });
  const isDockFull = pinnedTabs.length >= MAX_MIDDLE_TABS;
  const hint = isDockFull ? t('navigation.moreHintFull') : t('navigation.moreHint');
  const rows = useMemo(() => chunkItems(modules, columns), [columns, modules]);

  const rightActions = useMemo(
    () => [
      {
        accessibilityLabel: t('navigation.settings'),
        icon: SettingsIcon,
        key: 'more-settings',
        onPress: () => router.push('/settings'),
        testID: 'more-settings-button',
        type: 'icon' as const,
      },
    ],
    [router, t],
  );

  return (
    <View className="bg-background flex-1" onLayout={onLayout}>
      <RouteHeader rightActions={rightActions} title={t('common.more')} />
      <ScrollInteractionBoundary>
        {(scrollHandlers) => (
          <ScrollView
            {...scrollHandlers}
            contentContainerStyle={{
              flexGrow: 1,
              paddingBottom: insets.bottom + dockClearance + 24,
              paddingLeft,
              paddingRight,
              paddingTop: 16,
            }}
            contentInsetAdjustmentBehavior="automatic"
            scrollEnabled={!dragState && !armedCardId}
            showsVerticalScrollIndicator={false}
          >
            <View className="mx-auto w-full max-w-[720px] pb-2">
              {modules.length === 0 ? (
                <View className="flex-1 items-center justify-center py-16">
                  <Text className="text-muted-foreground text-center text-sm leading-6">
                    {t('navigation.moreEmpty')}
                  </Text>
                </View>
              ) : (
                <View className="gap-4">
                  {rows.map((row) => (
                    <View key={row.join('-')} className="flex-row gap-4">
                      {row.map((id) => {
                        const openModule = () => router.push(getNavHref(id) as Href);
                        return (
                          <View key={id} className="flex-1">
                            <DraggableMoreModuleCard
                              id={id}
                              isArmed={armedCardId === id}
                              isDragged={dragState?.source === 'more' && dragState.id === id}
                              onArmedChange={handleCardArmedChange}
                              onPress={openModule}
                            />
                          </View>
                        );
                      })}
                      {row.length < columns
                        ? ([0, 1] as const)
                            .slice(0, columns - row.length)
                            .map((slot) => (
                              <View key={`${row.join('-')}-spacer-${slot}`} className="flex-1" />
                            ))
                        : null}
                    </View>
                  ))}
                </View>
              )}

              <Text
                className="text-muted-foreground mt-8 text-center text-xs leading-5"
                testID="more-pin-hint"
              >
                {hint}
              </Text>
            </View>
          </ScrollView>
        )}
      </ScrollInteractionBoundary>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderCurve: 'continuous' },
});
