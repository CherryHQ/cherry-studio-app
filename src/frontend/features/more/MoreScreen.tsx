import SettingsIcon from '@cherrystudio/app-icons/icons/settings';
import { ScrollInteractionBoundary, ShortcutGrid } from '@cherrystudio/ui/components';
import { type Href, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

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
import { MiniAppBadge } from '@/frontend/components/MiniAppBadge';
import { usePinnedMiniApps } from '@/frontend/hooks/miniApps';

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
    <ShortcutGrid.Tile
      gesture={gesture}
      icon={<NavCardBadge id={id} />}
      label={label}
      onPress={onPress}
      state={isDragged ? 'dragged' : isArmed ? 'armed' : 'idle'}
      testID={`more-module-card-${id}`}
    />
  );
}

/** Hub for secondary functional modules that are not pinned onto the bottom floating dock. */
export function MoreScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const windowClass = useWindowClass();
  const fold = useFoldRegion();
  const dockClearance = useRootNavigationDockClearance();
  const { pinnedTabs, shellMode } = useNavigationShellLayout();
  const { dragState } = useNavigationShellInteraction();
  const [armedCardId, setArmedCardId] = useState<MoreModuleId | null>(null);
  const pinnedMiniAppsQuery = usePinnedMiniApps();
  const pinnedMiniApps = pinnedMiniAppsQuery.data ?? [];

  const handleCardArmedChange = useCallback((id: MoreModuleId, armed: boolean) => {
    setArmedCardId((current) => (armed ? id : current === id ? null : current));
  }, []);

  const modules = useMemo(() => resolveMoreModules(pinnedTabs), [pinnedTabs]);
  const hasVerticalFold = Boolean(fold && !isAcross(fold));
  const isWideUnfolded = windowClass === 'wide' && !hasVerticalFold;
  const trailingClearance = shellMode === 'vertical-rail' ? VERTICAL_RAIL_WIDTH : 0;
  const isDockFull = pinnedTabs.length >= MAX_MIDDLE_TABS;
  const hint = isDockFull ? t('navigation.moreHintFull') : t('navigation.moreHint');

  const rightActions = useMemo(
    () => [
      {
        accessibilityLabel: t('navigation.settings'),
        icon: SettingsIcon,
        key: 'more-settings',
        nativeIcon: require('@/assets/header-toolbar/settings.png'),
        onPress: () => router.push('/settings'),
        testID: 'more-settings-button',
        type: 'icon' as const,
      },
    ],
    [router, t],
  );

  return (
    <>
      <RouteHeader rightActions={rightActions} title={t('common.more')} />
      <ScrollInteractionBoundary>
        {(scrollHandlers) => (
          <ShortcutGrid
            bottomClearance={dockClearance}
            hint={hint}
            hintTestID="more-pin-hint"
            maxColumns={hasVerticalFold ? 2 : 3}
            scrollEnabled={!dragState && !armedCardId}
            scrollHandlers={scrollHandlers}
            secondaryChildren={
              pinnedMiniApps.length > 0
                ? pinnedMiniApps.map((app) => (
                    <ShortcutGrid.StaticTile
                      key={app.id}
                      icon={<MiniAppBadge icon={app.icon} tone={app.tone} />}
                      label={app.name}
                      onPress={() =>
                        router.push({ pathname: '/mini-apps/[appId]', params: { appId: app.id } })
                      }
                      subtitle={`v${app.currentVersion}`}
                      testID={`more-pinned-mini-app-${app.id}`}
                    />
                  ))
                : undefined
            }
            secondaryTitle={pinnedMiniApps.length > 0 ? t('miniApps.section.pinned') : undefined}
            trailingClearance={trailingClearance}
            wide={isWideUnfolded}
          >
            {modules.map((id) => (
              <DraggableMoreModuleCard
                key={id}
                id={id}
                isArmed={armedCardId === id}
                isDragged={dragState?.source === 'more' && dragState.id === id}
                onArmedChange={handleCardArmedChange}
                onPress={() => router.push(getNavHref(id) as Href)}
              />
            ))}
          </ShortcutGrid>
        )}
      </ScrollInteractionBoundary>
    </>
  );
}
