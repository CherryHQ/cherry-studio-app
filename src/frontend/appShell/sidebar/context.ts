import type { Href } from 'expo-router';
import { createContext, use } from 'react';

import type { NewConversationTarget } from '@/frontend/appShell/navigation/chat';

export type SidebarActions = {
  /** Closes an overlay and brings the chat back in front of any page beside the sidebar. */
  closeDrawer: () => void;
  navigateToSession: (
    href: Href,
    event?: { preventDefault?: () => void },
    options?: { replace?: boolean },
  ) => void;
  startNewConversation: (target: NewConversationTarget) => void;
  /** Closes an overlay without changing the page and waits for its closing transition. */
  prepareExternalNavigation: (signal: AbortSignal) => Promise<boolean>;
  /** Cancels pending drawer closes and dismisses an overlay drawer before pushing a modal/route. */
  prepareAccountNavigation: () => void;
  /** Brings the chat back in front of any page beside the sidebar, leaving an overlay open. */
  returnToChat: () => void;
  openScheduledTasks: () => void;
  openSettings: () => void;
  /** Pushes a settings subpage without closing an overlay drawer so back returns to it. */
  openSettingsSubpage: (
    target: '/settings/profile' | '/settings/usage' | '/settings/about/feedback/new',
  ) => void;
  openSearch?: () => void;
};

export const SidebarActionsContext = createContext<SidebarActions | null>(null);

export function useSidebarActions(part: string): SidebarActions {
  const context = use(SidebarActionsContext);

  if (!context) {
    throw new Error(`${part} must be rendered inside a Sidebar`);
  }

  return context;
}
