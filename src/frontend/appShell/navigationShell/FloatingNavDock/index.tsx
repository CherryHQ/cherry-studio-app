import { NavigationDock } from '@cherrystudio/ui/components';
import { unstable_useIsNavigating } from 'expo-router';

import { useNavigationShell } from '../state';
import { useNavigationDock } from '../useNavigationDock';

export function FloatingNavDock() {
  const shell = useNavigationShell();
  const isNavigating = unstable_useIsNavigating();
  const dock = useNavigationDock(shell, shell.isDockVisible);
  return (
    <NavigationDock.Bottom
      {...dock}
      enabled={!shell.isOnboardingBlocking && shell.shellMode === 'compact-dock'}
      navigationPending={isNavigating}
      surface={shell.activeDestination === 'chat' ? 'chat' : 'default'}
      onHeightChange={shell.reportDockHeight}
    />
  );
}
