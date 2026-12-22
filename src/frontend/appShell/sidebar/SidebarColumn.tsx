import {
  useSidebarLayout,
  type SidebarColumn,
  type SidebarColumnContent,
  type SidebarToggleAction,
} from '@cherrystudio/ui/layout';
import { createContext, type PropsWithChildren, use, useCallback, useMemo, useState } from 'react';

import { useCanDockSidebar } from '@/frontend/appShell/layout';
import { useIsChatFocused } from '@/frontend/appShell/navigation/chat';
import {
  useOptionalNavigationShellLayout,
  useReportMiddleColumnWidth,
} from '@/frontend/appShell/navigationShell/state';
import { usePreference } from '@/frontend/data';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { SidebarToggleContext } from './toggle';

type SidebarColumnState = {
  column: SidebarColumn;
  action: SidebarToggleAction | undefined;
  reservedWidth: number;
  setContent: (content: SidebarColumnContent) => void;
  setCollapsed: (isCollapsed: boolean) => void;
};

const logger = loggerService.withContext('SidebarColumn');

const SidebarColumnContext = createContext<SidebarColumnState | null>(null);

/** Owns what the left column shows, for both the drawer that sizes it and the sidebar inside it. */
export function SidebarColumnProvider({ children }: PropsWithChildren) {
  const canDock = useCanDockSidebar();
  const [content, setContent] = useState<SidebarColumnContent>('sidebar');
  // Kept across launches and window changes; only a wide window reads it.
  const [isCollapsed, setCollapsedPreference] = usePreference('ui.sidebar.collapsed');
  // The column switches before the write settles; a failed write puts it back.
  const setCollapsed = useCallback(
    (next: boolean) => {
      setCollapsedPreference(next).catch((error: unknown) => {
        logger.warn('Failed to save the sidebar collapse preference', error as Error);
      });
    },
    [setCollapsedPreference],
  );
  // Search sits in the column only while there is one; a compact window searches on its own page.
  if (!canDock && content === 'search') setContent('sidebar');
  const isChatFocused = useIsChatFocused();
  const layout = useOptionalNavigationShellLayout();
  const { column, action, reservedWidth } = useSidebarLayout({
    active: isChatFocused || (layout?.isSettingsRoute ?? false),
    canOpenCompactDrawer: layout?.isDrawerOverlayEligible ?? isChatFocused,
    content,
    hasRail: layout?.shellMode === 'wide-rail',
    isCollapsed,
    isWide: canDock,
  });
  const value = useMemo(
    () => ({ column, action, reservedWidth, setCollapsed, setContent }),
    [column, action, reservedWidth, setCollapsed],
  );

  return <SidebarColumnContext value={value}>{children}</SidebarColumnContext>;
}

/** The left column for the current window, focused destination and fold, if mounted. */
export function useOptionalSidebarColumn() {
  return use(SidebarColumnContext);
}

/** The left column for the current window, focused destination and fold. */
export function useSidebarColumn() {
  const state = use(SidebarColumnContext);
  if (!state) throw new Error('useSidebarColumn requires SidebarColumnProvider');
  return state;
}

/**
 * Shares the header's sidebar button with every page in the drawer. Rendered around the drawer,
 * where the column resolves once for all of them.
 */
export function SidebarToggleProvider({ children }: PropsWithChildren) {
  const { action, reservedWidth, setCollapsed } = useSidebarColumn();
  useReportMiddleColumnWidth('sidebar', reservedWidth);
  const value = useMemo(
    () => (action ? { action, setCollapsed } : undefined),
    [action, setCollapsed],
  );

  return <SidebarToggleContext value={value}>{children}</SidebarToggleContext>;
}
