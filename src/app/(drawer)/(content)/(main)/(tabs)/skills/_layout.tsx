import {
  ReadingFrame,
  useReadingWidthConstrained,
  useStackAppearance,
} from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';

export default function SkillsStackLayout() {
  const appearance = useStackAppearance();
  const isReadingWidthConstrained = useReadingWidthConstrained();

  return (
    <NavRouteHeaderScope destination="skills">
      <Stack
        screenLayout={ReadingFrame}
        screenOptions={withCrossTabStackOptions(appearance.form)}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen
          name="index"
          options={isReadingWidthConstrained ? appearance.constrained : appearance.moduleStack}
        />
      </Stack>
    </NavRouteHeaderScope>
  );
}
