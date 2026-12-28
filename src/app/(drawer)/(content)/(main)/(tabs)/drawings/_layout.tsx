import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  useModuleStackOptions,
} from '@/frontend/appShell/navigationShell';

// Drawing history is a root-stack flow rather than a drawer scene. It keeps a
// nested native stack because its Edit control uses `Stack.Toolbar`.
export default function DrawingsStackLayout() {
  const appearance = useStackAppearance();
  const screenOptions = useModuleStackOptions(appearance.moduleStack);

  return (
    <NavRouteHeaderScope destination="drawings">
      <Stack screenOptions={screenOptions} UNSTABLE_router={mainModuleStackRouterOverride}>
        <Stack.Screen name="index" />
        {/* The stage draws its own backdrop and grows out of the tapped card. */}
        <Stack.Screen name="templates" options={appearance.hostOverlay} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
