import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

export default function SkillsStackLayout() {
  const appearance = useStackAppearance();

  return (
    <NavRouteHeaderScope destination="marketplace">
      <Stack
        screenLayout={ReadingFrame}
        screenOptions={withCrossTabStackOptions(appearance.form)}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen name="index" />
        <Stack.Screen
          name="templates/[templateId]"
          getId={({ params }) =>
            `${getSingleRouteParam(params?.templateId)}:${getSingleRouteParam(params?.templateLanguage)}`
          }
        />
      </Stack>
    </NavRouteHeaderScope>
  );
}
