import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';
import type { NavigationState } from 'expo-router/react-navigation';
import { useMemo } from 'react';

import { mainHeaderScreenOptions, RouteHeaderProvider } from '@/frontend/appShell/header';
import {
  CHAT_ROOT_ROUTE_NAMES,
  mainModuleStackRouterOverride,
  withCrossTabStackOptions,
} from '@/frontend/appShell/navigationShell';

type ChatStackScreenOptionsContext = {
  navigation: { getState: () => Readonly<NavigationState> | undefined };
  route: { key?: string };
};

/**
 * Native-stack host for the chat surface. Root source switches (`/`, `/remote`, `/team`) use
 * `conversationRoot` (`peer`), while pushed chat routes above index 0 (e.g. expanding a remote
 * session preview) use `conversationPushed` (`drill`).
 */
export default function ChatStackLayout() {
  const appearance = useStackAppearance();
  const rootOptions = useMemo(
    () => ({ ...mainHeaderScreenOptions, ...appearance.conversationRoot }),
    [appearance.conversationRoot],
  );
  const pushedOptions = useMemo(
    () => ({ ...mainHeaderScreenOptions, ...appearance.conversationPushed }),
    [appearance.conversationPushed],
  );
  const crossTabRoot = useMemo(() => withCrossTabStackOptions(rootOptions), [rootOptions]);
  const crossTabPushed = useMemo(() => withCrossTabStackOptions(pushedOptions), [pushedOptions]);

  return (
    <RouteHeaderProvider rootAction="drawer" rootRouteNames={CHAT_ROOT_ROUTE_NAMES}>
      <Stack
        screenOptions={(ctx: ChatStackScreenOptionsContext) => {
          const state = ctx.navigation.getState();
          // Note: during the initial uncommitted render of a push/replace, `getState()` may still
          // reflect the previous snapshot (returning -1), safely falling back to root options.
          const routeIndex =
            ctx.route.key === undefined
              ? 0
              : (state?.routes?.findIndex((route) => route.key === ctx.route.key) ?? 0);
          return routeIndex > 0 ? crossTabPushed(ctx) : crossTabRoot(ctx);
        }}
        UNSTABLE_router={mainModuleStackRouterOverride}
      />
    </RouteHeaderProvider>
  );
}
