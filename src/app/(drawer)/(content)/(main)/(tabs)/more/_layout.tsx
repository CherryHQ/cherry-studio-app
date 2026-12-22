import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';

export default function MoreStackLayout() {
  const appearance = useStackAppearance();

  return (
    <NavRouteHeaderScope destination="more">
      <Stack
        screenOptions={withCrossTabStackOptions(appearance.moduleStack)}
        UNSTABLE_router={mainModuleStackRouterOverride}
      />
    </NavRouteHeaderScope>
  );
}
