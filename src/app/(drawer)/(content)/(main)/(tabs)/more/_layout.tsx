import { Stack } from 'expo-router';

import {
  getMainTabHeaderOptions,
  mainModuleStackRouterOverride,
  NavRouteHeaderScope,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

export default function MoreStackLayout() {
  const [backgroundColor, foregroundColor] = useThemeColor(['background', 'foreground']);

  return (
    <NavRouteHeaderScope destination="more">
      <Stack
        screenOptions={withCrossTabStackOptions(
          getMainTabHeaderOptions({ backgroundColor, foregroundColor }),
        )}
        UNSTABLE_router={mainModuleStackRouterOverride}
      />
    </NavRouteHeaderScope>
  );
}
