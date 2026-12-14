import { NavigationDock } from '@cherrystudio/ui/components';

import { useNavigationShell } from './state';
import { useNavigationDock } from './useNavigationDock';

export function VerticalNavRail() {
  const shell = useNavigationShell();
  if (shell.isOnboardingBlocking || shell.shellMode !== 'vertical-rail') return null;
  return <VerticalNavRailContent shell={shell} />;
}
function VerticalNavRailContent({ shell }: { shell: ReturnType<typeof useNavigationShell> }) {
  const dock = useNavigationDock(shell, shell.isVerticalRailVisible);
  return <NavigationDock.Rail {...dock} />;
}
