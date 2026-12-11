import { Stack, useNavigation } from 'expo-router';
import { View } from 'react-native';

import { headerScreenOptions, RouteHeaderProvider } from '@/frontend/appShell/header';
import { getRootHeaderStyle, paintingRouteId } from '@/frontend/appShell/navigation';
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
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

// Top-level destinations stay alive inside `(tabs)`; secondary overlays sit above them on this Stack.
export const unstable_settings = { initialRouteName: '(tabs)' };

/**
 * The content region beside the sidebar and navigation rail.
 * Top-level module stacks live inside `(tabs)` so visited tabs remain mounted;
 * `(main)` pushes overlays (`scheduled-tasks`, `trash`, `paintings`) above `(tabs)` and falls
 * back to `back` for direct leaf children such as `trash` and `paintings`.
 */
export default function MainStackLayout() {
  const [backgroundColor, foregroundColor] = useThemeColor(['background', 'foreground']);
  const { shellMode } = useNavigationShellLayout();
  const isWide = shellMode === 'wide-rail';
  const navigation = useNavigation();
  useRegisterMainNavigator(navigation);

  return (
    <OverlaySidebarPresenceProvider>
      <ChatProvider>
        <RouteHeaderProvider rootAction="back">
          <View className="flex-1 bg-background">
            <RemoteSessionSheetHost>
              <Stack
                screenOptions={{
                  ...headerScreenOptions,
                  contentStyle: { backgroundColor },
                  headerStyle: getRootHeaderStyle(backgroundColor),
                  headerTransparent: isLiquidGlassAvailable,
                  headerTintColor: foregroundColor,
                }}
              >
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                <Stack.Screen
                  name="scheduled-tasks"
                  options={
                    isWide
                      ? { animation: 'none', gestureEnabled: false, headerShown: false }
                      : { gestureEnabled: true, headerShown: false }
                  }
                />
                <Stack.Screen name="trash" />
                <Stack.Screen
                  // Task notifications reuse their task; each new draft owns its own page.
                  getId={({ params }) => paintingRouteId(params)}
                  name="paintings/index"
                  options={{
                    // Keep the full-bleed board's native canvas in sync with the app theme.
                    contentStyle: { backgroundColor },
                    headerStyle: { backgroundColor: 'transparent' },
                    headerTransparent: true,
                    title: '',
                  }}
                />
                {/* Released task links and viewer routes redirect into the board. */}
                <Stack.Screen
                  name="paintings/[paintingId]"
                  options={{ contentStyle: { backgroundColor }, headerShown: false }}
                />
                <Stack.Screen
                  name="paintings/[paintingId]/conversation"
                  options={{ contentStyle: { backgroundColor }, headerShown: false }}
                />
              </Stack>
              <FloatingNavDock />
              <VerticalNavRail />
              <NavPinPopover />
              <FloatingDragOverlay />
            </RemoteSessionSheetHost>
          </View>
        </RouteHeaderProvider>
      </ChatProvider>
    </OverlaySidebarPresenceProvider>
  );
}
