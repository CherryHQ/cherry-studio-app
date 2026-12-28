import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';
import { useMemo } from 'react';

import { mainHeaderScreenOptions, RouteHeaderProvider } from '@/frontend/appShell/header';
import {
  CHAT_ROOT_ROUTE_NAMES,
  mainModuleStackRouterOverride,
  useModuleStackOptions,
} from '@/frontend/appShell/navigationShell';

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
  const screenOptions = useModuleStackOptions(rootOptions, pushedOptions);

  return (
    <RouteHeaderProvider rootAction="drawer" rootRouteNames={CHAT_ROOT_ROUTE_NAMES}>
      <Stack screenOptions={screenOptions} UNSTABLE_router={mainModuleStackRouterOverride} />
    </RouteHeaderProvider>
  );
}
