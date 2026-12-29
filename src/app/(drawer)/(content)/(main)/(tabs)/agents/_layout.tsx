import {
  ReadingFrame,
  useReadingWidthConstrained,
  useStackAppearance,
} from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  useModuleStackOptions,
} from '@/frontend/appShell/navigationShell';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

export default function AgentsStackLayout() {
  const appearance = useStackAppearance();
  const screenOptions = useModuleStackOptions(appearance.form);
  const isReadingWidthConstrained = useReadingWidthConstrained();

  // Child editors are forms, not lists: they inherit `appearance.form` (opaque header)
  // so the native stack owns their top inset immediately, while `index` uses a transparent
  // floating Liquid Glass header unless constrained width moves InlineSearch into content.
  return (
    <NavRouteHeaderScope destination="agents">
      <Stack
        screenLayout={ReadingFrame}
        screenOptions={screenOptions}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen
          name="index"
          options={isReadingWidthConstrained ? appearance.constrained : appearance.moduleStack}
        />
        <Stack.Screen
          // One editor per Agent, so a repeated tap reuses it instead of stacking a copy.
          getId={({ params }) => getSingleRouteParam(params?.agentId)}
          name="[agentId]/edit"
        />
        <Stack.Screen
          getId={({ params }) => getSingleRouteParam(params?.agentId)}
          name="[agentId]/memory"
        />
        <Stack.Screen name="new" />
      </Stack>
    </NavRouteHeaderScope>
  );
}
