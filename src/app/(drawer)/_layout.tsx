import { useStackAppearance, Inline, ContentStack, routeOptions } from '@cherrystudio/ui/layout';
import { NavigationFrame } from '@cherrystudio/ui/shell';
import { Stack } from 'expo-router';

import {
  ChatDockLayoutProvider,
  FoldRegionProvider,
  useCanDockSidebar,
  WindowFoldRegion,
} from '@/frontend/appShell/layout';
import { FirstUseGate } from '@/frontend/appShell/navigation';
import { ChatSourceProvider } from '@/frontend/appShell/navigation/chat';
import {
  NAV_ROUTE_MANIFEST,
  NavigationShellProvider,
  useNavigationShellLayout,
  WideNavRail,
} from '@/frontend/appShell/navigationShell';
import {
  DockedSidebar,
  SidebarColumnProvider,
  SidebarToggleProvider,
} from '@/frontend/appShell/sidebar';
import {
  SpeechPlaybackInsetProvider,
  SpeechPlaybackOverlay,
} from '@/frontend/appShell/speechPlayback';
import { RealtimeVoiceOverlay } from '@/frontend/features/chat/voice/RealtimeVoiceOverlay';
import { SidebarSearchPanel } from '@/frontend/features/search/SidebarSearchPanel';

export const unstable_settings = { initialRouteName: '(content)' };

export default function DrawerLayout() {
  return (
    <FirstUseGate>
      <ChatSourceProvider>
        <FoldRegionProvider>
          <WindowFoldRegion>
            <NavigationShellProvider>
              <DrawerShell />
            </NavigationShellProvider>
          </WindowFoldRegion>
        </FoldRegionProvider>
      </ChatSourceProvider>
    </FirstUseGate>
  );
}

function DrawerShell() {
  const { middleColumnWidth, shellMode } = useNavigationShellLayout();
  const canDock = useCanDockSidebar();
  const isWide = shellMode === 'wide-rail';
  const appearance = useStackAppearance();

  return (
    <NavigationFrame middleColumnWidth={middleColumnWidth} rail={isWide ? <WideNavRail /> : null}>
      <SidebarColumnProvider>
        <ChatDockLayoutProvider>
          <SidebarToggleProvider>
            <Inline size="fill" align="stretch">
              {canDock ? <DockedSidebar searchPanel={SidebarSearchPanel} /> : null}
              <SpeechPlaybackInsetProvider>
                <ContentStack size="remaining">
                  <Stack screenOptions={appearance.canvas}>
                    <Stack.Screen name="(content)" />
                    <Stack.Screen
                      name={NAV_ROUTE_MANIFEST.settings.stackRoute}
                      options={routeOptions.panel(isWide)}
                    />
                  </Stack>
                  <SpeechPlaybackOverlay />
                  <RealtimeVoiceOverlay />
                </ContentStack>
              </SpeechPlaybackInsetProvider>
            </Inline>
          </SidebarToggleProvider>
        </ChatDockLayoutProvider>
      </SidebarColumnProvider>
    </NavigationFrame>
  );
}
