import SettingsIcon from '@cherrystudio/app-icons/icons/settings';
import { ScrollInteractionBoundary, ShortcutGrid } from '@cherrystudio/ui/components';
import { type Href, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions } from 'react-native';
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
const SHORTCUT_GRID_PAGE_GUTTER = 16;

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
  const trailingClearance = shellMode === 'vertical-rail' ? VERTICAL_RAIL_WIDTH : 0;
  const columns = resolveMoreGridColumns({
    containerWidth,
    fontScale,
    hasVerticalFold: Boolean(fold && !isAcross(fold)),
    horizontalPadding:
      insets.left + Math.max(insets.right, trailingClearance) + SHORTCUT_GRID_PAGE_GUTTER * 2,
    isWideWindow: windowClass === 'wide',
  });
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
            columns={columns}
            hint={hint}
            hintTestID="more-pin-hint"
            onLayout={onLayout}
            scrollEnabled={!dragState && !armedCardId}
            scrollHandlers={scrollHandlers}
            trailingClearance={trailingClearance}
            wide={columns === 3}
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
