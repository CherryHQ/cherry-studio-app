import { Stack } from 'expo-router';

import { mainHeaderScreenOptions, RouteHeaderProvider } from '@/frontend/appShell/header';
import { getTransparentHeaderStyle } from '@/frontend/appShell/navigation';
import {
  mainModuleStackRouterOverride,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

const CHAT_ROOT_ROUTE_NAMES = ['index', 'remote', 'team'] as const;

/**
 * Native-stack host for the chat surface. The drawer scene itself renders no
 * header; `MainHeader` drives this stack's toolbar and search-bar slots, which
 * only exist inside a native stack screen. The header module decides whether that
 * native header exists, and the route declares it here so the first frame already
 * has the right one.
 */
export default function ChatStackLayout() {
  const [foregroundColor, chatBackgroundColor] = useThemeColor(['foreground', 'chat-background']);

  return (
    <RouteHeaderProvider rootAction="drawer" rootRouteNames={CHAT_ROOT_ROUTE_NAMES}>
      <Stack
        screenOptions={withCrossTabStackOptions({
          ...mainHeaderScreenOptions,
          contentStyle: { backgroundColor: chatBackgroundColor },
          headerStyle: getTransparentHeaderStyle(),
          headerTintColor: foregroundColor,
          scrollEdgeEffects: isLiquidGlassAvailable
            ? ({ top: 'soft', bottom: 'soft' } as const)
            : undefined,
        })}
        UNSTABLE_router={mainModuleStackRouterOverride}
      />
    </RouteHeaderProvider>
  );
}
