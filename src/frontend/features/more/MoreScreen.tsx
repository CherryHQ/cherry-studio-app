import SettingsIcon from '@cherrystudio/app-icons/icons/settings';
import { ScrollInteractionBoundary, Typography } from '@cherrystudio/ui/components';
import { PageContainer, layoutSpacing, ContentStack, Inline } from '@cherrystudio/ui/layout';
import { type Href, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';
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
} from '@/frontend/appShell/navigationShell';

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
      : 'bg-card border-border-subtle active:opacity-80';
  return `min-h-16 grow flex-row items-center gap-3 rounded-3xl border py-3 pr-4 pl-3 ${stateClass}`;
}

function MoreModuleCardBody({ id, label }: { id: MoreModuleId; label: string }) {
  return (
    <>
      <NavCardBadge id={id} />
      <Typography.Body emphasis="medium" fit="remaining" numberOfLines={1}>
        {label}
      </Typography.Body>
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
  const windowClass = useWindowClass();
  const fold = useFoldRegion();
  const dockClearance = useRootNavigationDockClearance();
  const { pinnedTabs } = useNavigationShellLayout();
  const { dragState } = useNavigationShellInteraction();
  const [armedCardId, setArmedCardId] = useState<MoreModuleId | null>(null);

  const handleCardArmedChange = useCallback((id: MoreModuleId, armed: boolean) => {
    setArmedCardId((current) => (armed ? id : current === id ? null : current));
  }, []);

  const modules = useMemo(() => resolveMoreModules(pinnedTabs), [pinnedTabs]);
  const isWideUnfolded = windowClass === 'wide' && !(fold && !isAcross(fold));
  const columns = isWideUnfolded ? 3 : 2;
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
    <View className="bg-background flex-1">
      <RouteHeader rightActions={rightActions} title={t('common.more')} />
      <ScrollInteractionBoundary>
        {(scrollHandlers) => (
          <ScrollView
            {...scrollHandlers}
            contentContainerClassName="grow pt-3"
            contentContainerStyle={{
              paddingBottom: insets.bottom + dockClearance + layoutSpacing.listBottomPadding,
              paddingLeft: insets.left + layoutSpacing.pageGutter,
              paddingRight: insets.right + layoutSpacing.pageGutter,
            }}
            contentInsetAdjustmentBehavior="automatic"
            scrollEnabled={!dragState && !armedCardId}
            showsVerticalScrollIndicator={false}
          >
            <PageContainer className="pb-2" gutter="none" maxWidth="reading">
              {modules.length === 0 ? (
                <View className="flex-1 items-center justify-center py-16">
                  <Text className="text-muted-foreground text-center text-sm leading-6">
                    {t('navigation.moreEmpty')}
                  </Text>
                </View>
              ) : (
                <ContentStack gap="item">
                  {rows.map((row) => (
                    <Inline key={row.join('-')} align="stretch" gap="item">
                      {row.map((id) => {
                        const openModule = () => router.push(getNavHref(id) as Href);
                        return (
                          <ContentStack key={id} size="fill">
                            <DraggableMoreModuleCard
                              id={id}
                              isArmed={armedCardId === id}
                              isDragged={dragState?.source === 'more' && dragState.id === id}
                              onArmedChange={handleCardArmedChange}
                              onPress={openModule}
                            />
                          </ContentStack>
                        );
                      })}
                      {row.length < columns
                        ? ([0, 1] as const)
                            .slice(0, columns - row.length)
                            .map((slot) => (
                              <ContentStack key={`${row.join('-')}-spacer-${slot}`} size="fill" />
                            ))
                        : null}
                    </Inline>
                  ))}
                </ContentStack>
              )}

              <Text
                className="text-muted-foreground mt-6 text-center text-xs leading-5"
                testID="more-pin-hint"
              >
                {hint}
              </Text>
            </PageContainer>
          </ScrollView>
        )}
      </ScrollInteractionBoundary>
    </View>
  );
}
