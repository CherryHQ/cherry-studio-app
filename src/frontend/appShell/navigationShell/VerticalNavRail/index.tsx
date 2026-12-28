import { NavigationDock } from '@cherrystudio/ui/components';

import { useNavigationShell, useNavigationShellLayout } from '../state';
import { useNavigationDock } from '../useNavigationDock';

export function VerticalNavRail() {
  const { isOnboardingBlocking, shellMode } = useNavigationShellLayout();
  if (isOnboardingBlocking || shellMode !== 'vertical-rail') return null;
  return <VerticalNavRailContent />;
}
function VerticalNavRailContent() {
  const shell = useNavigationShell();
  const dock = useNavigationDock(shell, shell.isVerticalRailVisible);
  return <NavigationDock.Rail {...dock} />;
}
