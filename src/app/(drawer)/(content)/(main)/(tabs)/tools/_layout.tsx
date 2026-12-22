import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';

export default function BuiltinToolsStackLayout() {
  const appearance = useStackAppearance();
  return (
    <NavRouteHeaderScope destination="builtinTools">
      <Stack
        screenLayout={ReadingFrame}
        screenOptions={withCrossTabStackOptions(appearance.form)}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" options={appearance.moduleStack} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
