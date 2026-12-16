import { Stack } from 'expo-router';

import { FormContentFrame, useIsFormContentConstrained } from '@/frontend/appShell/layout';
import {
  getMainTabHeaderOptions,
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

export default function SkillsStackLayout() {
  const foreground = useThemeColor('foreground');
  const background = useThemeColor('background');
  const isFormContentConstrained = useIsFormContentConstrained();

  return (
    <NavRouteHeaderScope destination="marketplace">
      <Stack
        screenLayout={FormContentFrame}
        screenOptions={withCrossTabStackOptions(
          getMainTabHeaderOptions({
            backgroundColor: background,
            foregroundColor: foreground,
            opaque: true,
          }),
        )}
        UNSTABLE_router={mainModuleStackRouterOverride}
      >
        <Stack.Screen
          name="index"
          options={getMainTabHeaderOptions({
            backgroundColor: background,
            foregroundColor: foreground,
            // Wide-window search is a content row; the header must reserve its own space.
            opaque: isFormContentConstrained,
          })}
        />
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
