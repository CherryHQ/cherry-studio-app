import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  useModuleStackOptions,
} from '@/frontend/appShell/navigationShell';

export default function BuiltinToolsStackLayout() {
  const appearance = useStackAppearance();
  const screenOptions = useModuleStackOptions(appearance.form);
  return (
    <NavRouteHeaderScope destination="builtinTools">
      <Stack
        screenLayout={ReadingFrame}
        screenOptions={screenOptions}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" options={appearance.moduleStack} />
      </Stack>
    </NavRouteHeaderScope>
  );
}
