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
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

export default function AgentMarketStackLayout() {
  const appearance = useStackAppearance();
  const isReadingWidthConstrained = useReadingWidthConstrained();

  return (
    <NavRouteHeaderScope destination="agentMarket">
      <Stack
        screenLayout={ReadingFrame}
        screenOptions={withCrossTabStackOptions(appearance.form)}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen
          name="index"
          options={isReadingWidthConstrained ? appearance.constrained : appearance.moduleStack}
        />
        <Stack.Screen
          name="[templateId]"
          getId={({ params }) =>
            `${getSingleRouteParam(params?.templateId)}:${getSingleRouteParam(params?.templateLanguage)}`
          }
        />
      </Stack>
    </NavRouteHeaderScope>
  );
}
