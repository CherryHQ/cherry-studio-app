import { useSelectionListInset } from '@cherrystudio/ui/layout';

import { useNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

export function useListBottomInset(): number {
  const dockClearance = useNavigationDockClearance();

  return useSelectionListInset(dockClearance);
}
