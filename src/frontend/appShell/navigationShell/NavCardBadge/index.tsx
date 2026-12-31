import { NavigationDock } from '@cherrystudio/ui/components';

import type { MoreModuleId } from '../dockTabs';
import { getNavLaunchpadArtwork } from '../navIconRegistry';

export function NavCardBadge({ id }: { id: MoreModuleId }) {
  return <NavigationDock.Badge source={getNavLaunchpadArtwork(id)} />;
}
