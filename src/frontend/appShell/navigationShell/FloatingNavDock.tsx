import { NavigationDock } from '@cherrystudio/ui/components';

import { useNavigationShell } from './state';
import { useNavigationDock } from './useNavigationDock';

export function FloatingNavDock() {
  const shell = useNavigationShell();
  const dock = useNavigationDock(shell, shell.isDockVisible);
  return (
    <NavigationDock.Bottom
      {...dock}
      enabled={!shell.isOnboardingBlocking && shell.shellMode === 'compact-dock'}
      surface={shell.activeDestination === 'chat' ? 'chat' : 'default'}
      onHeightChange={shell.reportDockHeight}
    />
  );
}
