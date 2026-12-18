import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import { mainHeaderScreenOptions, RouteHeaderProvider } from '@/frontend/appShell/header';
import {
  mainModuleStackRouterOverride,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';

const CHAT_ROOT_ROUTE_NAMES = ['index', 'remote', 'team', 'ssh-agent'] as const;

/**
 * Native-stack host for the chat surface. The drawer scene itself renders no
 * header; `MainHeader` drives this stack's toolbar and search-bar slots, which
 * only exist inside a native stack screen. The header module decides whether that
 * native header exists, and the route declares it here so the first frame already
 * has the right one.
 */
export default function ChatStackLayout() {
  const appearance = useStackAppearance();

  return (
    <RouteHeaderProvider rootAction="drawer" rootRouteNames={CHAT_ROOT_ROUTE_NAMES}>
      <Stack
        screenOptions={withCrossTabStackOptions({
          ...mainHeaderScreenOptions,
          ...appearance.conversationRoot,
        })}
        UNSTABLE_router={mainModuleStackRouterOverride}
      />
    </RouteHeaderProvider>
  );
}
