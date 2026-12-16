import { useStackAppearance, routeOptions } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';

// Drawing history is a root-stack flow rather than a drawer scene. It keeps a
// nested native stack because its Edit control uses `Stack.Toolbar`.
export default function DrawingsStackLayout() {
  const appearance = useStackAppearance();

  return (
    <NavRouteHeaderScope destination="drawings">
      <Stack
        screenOptions={withCrossTabStackOptions(appearance.moduleStack)}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" />
        {/* The stage draws its own backdrop and grows out of the tapped card. */}
        <Stack.Screen name="templates" options={routeOptions.overlay} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
