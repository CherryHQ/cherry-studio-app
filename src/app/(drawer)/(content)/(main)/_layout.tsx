import { StateRegion, useScreenOrientation, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack, useNavigation } from 'expo-router';

import { RouteHeaderProvider } from '@/frontend/appShell/header';
import { paintingRouteId } from '@/frontend/appShell/navigation';
import {
  FloatingDragOverlay,
  FloatingNavDock,
  NavPinPopover,
  useNavigationShellLayout,
  useRegisterMainNavigator,
  VerticalNavRail,
} from '@/frontend/appShell/navigationShell';
import { OverlaySidebarPresenceProvider } from '@/frontend/appShell/sidebar';
import { RemoteSessionSheetHost } from '@/frontend/features/chat/remote';
import { ChatProvider } from '@/frontend/features/chat/runtime';

// Top-level destinations stay alive inside `(tabs)`; secondary overlays sit above them on this Stack.
export const unstable_settings = { initialRouteName: '(tabs)' };

/**
 * The content region beside the sidebar and navigation rail.
 * Top-level module stacks live inside `(tabs)` so visited tabs remain mounted;
 * `(main)` pushes overlays (`scheduled-tasks`, `trash`, `paintings`) above `(tabs)` and falls
 * back to `back` for direct leaf children such as `trash` and `paintings`.
 */
export default function MainStackLayout() {
  const appearance = useStackAppearance();
  const landscapeOrientation = useScreenOrientation('allow-landscape');
  const { shellMode } = useNavigationShellLayout();
  const isWide = shellMode === 'wide-rail';
  const navigation = useNavigation();
  useRegisterMainNavigator(navigation);

  return (
    <OverlaySidebarPresenceProvider>
      <ChatProvider>
        <RouteHeaderProvider rootAction="back">
          <StateRegion placement="page" spacing="none">
            <RemoteSessionSheetHost>
              <Stack screenOptions={appearance.main}>
                <Stack.Screen name="(tabs)" options={appearance.hidden} />
                <Stack.Screen name="notifications" options={appearance.panel(isWide)} />
                <Stack.Screen name="scheduled-tasks" options={appearance.panel(isWide)} />
                <Stack.Screen name="trash" />
                <Stack.Screen name="video-studio" options={appearance.viewer} />
                <Stack.Screen
                  // Task notifications reuse their task; each new draft owns its own page.
                  getId={({ params }) => paintingRouteId(params)}
                  name="paintings/index"
                  options={appearance.stage}
                />
                {/* Released task links and viewer routes redirect into the board. */}
                <Stack.Screen name="paintings/[paintingId]" options={appearance.instant} />
                <Stack.Screen
                  name="paintings/[paintingId]/conversation"
                  options={appearance.instant}
                />
                <Stack.Screen
                  name="mini-apps/[appId]"
                  options={{ ...appearance.canvas, orientation: landscapeOrientation }}
                />
              </Stack>
              <FloatingNavDock />
              <VerticalNavRail />
              <NavPinPopover />
              <FloatingDragOverlay />
            </RemoteSessionSheetHost>
          </StateRegion>
        </RouteHeaderProvider>
      </ChatProvider>
    </OverlaySidebarPresenceProvider>
  );
}
