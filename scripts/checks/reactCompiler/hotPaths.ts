export const REACT_COMPILER_HOT_PATHS = [
  'packages/ui/src/components/composer/components/composer/index.tsx',
  'packages/ui/src/components/composer/components/composer-clearance/index.tsx',
  'packages/ui/src/components/composer/components/composer-dock/index.tsx',
  'packages/ui/src/components/composer/components/composer-editor/index.tsx',
  'packages/ui/src/components/composer/components/composer-expansion/index.tsx',
  'src/frontend/features/chat/components/ChatWorkspace/index.tsx',
  'src/frontend/components/Message/MessageList/index.tsx',
  'src/frontend/appShell/sidebar/components/Sidebar/index.tsx',
  'src/frontend/appShell/sidebar/components/SidebarFooter/index.tsx',
  'src/frontend/appShell/sidebar/components/SidebarRecents/index.tsx',
  'src/frontend/appShell/sidebar/components/SidebarConversationList/index.tsx',
  'src/frontend/features/drawings/index.tsx',
  'src/frontend/appShell/navigationShell/FloatingNavDock/index.tsx',
] as const;

export const KNOWN_REACT_COMPILER_BAILOUTS: Readonly<Record<string, readonly string[]>> = {
  'packages/ui/src/components/composer/components/composer-dock/index.tsx': ['ComposerDock'],
  'src/frontend/appShell/sidebar/components/Sidebar/index.tsx': ['SidebarRouteObserver'],
};
