import { Stack } from 'expo-router';

import { headerScreenOptions } from '@/frontend/appShell/header';
import { FormContentFrame } from '@/frontend/appShell/layout';
import {
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

export default function McpStackLayout() {
  const foreground = useThemeColor('foreground');
  const background = useThemeColor('background');
  return (
    <NavRouteHeaderScope destination="mcp">
      <Stack
        screenLayout={FormContentFrame}
        screenOptions={withCrossTabStackOptions({
          ...headerScreenOptions,
          headerTransparent: false,
          headerTintColor: foreground,
          contentStyle: { backgroundColor: background },
        })}
        UNSTABLE_router={mainModuleStackRouterOverride}
      />
    </NavRouteHeaderScope>
  );
}
