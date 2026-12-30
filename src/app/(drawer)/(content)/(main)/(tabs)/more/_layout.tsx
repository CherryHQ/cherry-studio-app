import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  useModuleStackOptions,
} from '@/frontend/appShell/navigationShell';

export default function MoreStackLayout() {
  const appearance = useStackAppearance();
  const screenOptions = useModuleStackOptions(appearance.moduleStack);

  return (
    <NavRouteHeaderScope destination="more">
      <Stack screenOptions={screenOptions} UNSTABLE_router={mainModuleStackRouterOverride} />
    </NavRouteHeaderScope>
  );
}
