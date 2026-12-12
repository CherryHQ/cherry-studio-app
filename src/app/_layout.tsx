import {
  Alert,
  BottomSheetProvider,
  OverlayNavigationProvider,
  Portal,
  Toast,
} from '@cherrystudio/ui/shell';

import '../frontend/styles/global.css';
import '@/bootstrap/preboot/abortSignal';
import '@/bootstrap/preboot/blob';
import '@/bootstrap/preboot/promise';
import '@/bootstrap/preboot/webCrypto';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { HeroUINativeProvider } from 'heroui-native/provider';
import type { PropsWithChildren } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { withUniwind } from 'uniwind';

import {
  AppBootstrapGate,
  AppBootstrapPostReady,
  AppBootstrapProvider,
  useAppBootstrapState,
} from '@/bootstrap';
import { AccountSessionGate, OrganizationLockAppearance } from '@/frontend/appShell/account';
import { AppUpdateProvider } from '@/frontend/appShell/appUpdate';
import { BackgroundActivityBridge } from '@/frontend/appShell/backgroundActivity';
import { ConversationProvider } from '@/frontend/appShell/conversation';
import { FeedbackCaptureProvider, FeedbackHintProvider } from '@/frontend/appShell/feedback';
import { headerScreenOptions, RouteHeaderProvider } from '@/frontend/appShell/header';
import { getRootHeaderStyle, NavigationThemeProvider } from '@/frontend/appShell/navigation';
import { AppStatusBar, BackgroundKeyboardDismissBridge } from '@/frontend/appShell/navigationShell';
import { configureReporting, wrapReportingRoot } from '@/frontend/appShell/observability';
import { PrivacyConsentGate } from '@/frontend/appShell/privacy';
import { AppErrorBoundary } from '@/frontend/appShell/recovery';
import { APP_SEARCH_TRANSITION_DURATION_MS } from '@/frontend/appShell/search';
import { MarkdownClipboardFeedback } from '@/frontend/appShell/sharing';
import {
  StartupChatInputMeasurement,
  StartupCoordinator,
  StartupRouteReadyReporter,
  useAfterStartupIdle,
  useStartupCoverVisible,
} from '@/frontend/appShell/startup';
import { SystemEntryBridge } from '@/frontend/appShell/systemEntry';
import { UuRemoteCallbackBridge } from '@/frontend/appShell/uuRemote';
import { MermaidRendererHost } from '@/frontend/components/MermaidDiagram/host';
import { QueryProvider } from '@/frontend/data/QueryProvider';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { LanguagePreferenceObserver } from '@/frontend/i18n';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

// Hold the native launch screen until bootstrap and initial content are ready.
void SplashScreen.preventAutoHideAsync().catch(() => {});

// The router integration has to be live before the first screen mounts, so this
// runs at module scope alongside the splash screen hold rather than in an effect.
configureReporting('layout');

const RootGestureView = withUniwind(GestureHandlerRootView);

function RootLayout() {
  return (
    <RootGestureView className="flex-1">
      {/* iOS warmup focuses and removes a hidden input on the startup main thread. */}
      <KeyboardProvider preload={Platform.OS !== 'ios'}>
        <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false }, toast: 'disabled' }}>
          <OverlayNavigationProvider>
            <Portal.AccessibilityBoundary>
              <Toast.Provider>
                <QueryProvider>
                  <AppBootstrapProvider deferPostReady>
                    <BootstrapStartupCoordinator>
                      <AppBootstrapGate>
                        <StartupRouteReadyReporter>
                          {/* Inside the reporter so a failed first render still lays out and ends startup. */}
                          <AppErrorBoundary>
                            <NavigationThemeProvider>
                              <AppStatusBar />
                              <BackgroundKeyboardDismissBridge />
                              <OrganizationLockAppearance>
                                <AppAlertProvider>
                                  <BottomSheetProvider>
                                    <RouteHeaderProvider rootAction="back">
                                      <AppUpdateProvider>
                                        <BackgroundActivityBridge />
                                        <LanguagePreferenceObserver />
                                        <MarkdownClipboardFeedback />
                                        <UuRemoteCallbackBridge />
                                        {/* Before the navigator, so opaque screens cover the renderer page. */}
                                        <MermaidRendererHost />
                                        <FeedbackCaptureProvider>
                                          <FeedbackHintProvider>
                                            <AccountSessionGate>
                                              <ConversationProvider>
                                                <SystemEntryBridge>
                                                  <StartupChatInputMeasurement>
                                                    <RootStack />
                                                  </StartupChatInputMeasurement>
                                                </SystemEntryBridge>
                                              </ConversationProvider>
                                            </AccountSessionGate>
                                          </FeedbackHintProvider>
                                        </FeedbackCaptureProvider>
                                        <PrivacyConsentGate />
                                        <PostSplashOverlays />
                                      </AppUpdateProvider>
                                    </RouteHeaderProvider>
                                  </BottomSheetProvider>
                                </AppAlertProvider>
                              </OrganizationLockAppearance>
                            </NavigationThemeProvider>
                          </AppErrorBoundary>
                        </StartupRouteReadyReporter>
                      </AppBootstrapGate>
                    </BootstrapStartupCoordinator>
                  </AppBootstrapProvider>
                </QueryProvider>
              </Toast.Provider>
            </Portal.AccessibilityBoundary>
          </OverlayNavigationProvider>
        </HeroUINativeProvider>
      </KeyboardProvider>
    </RootGestureView>
  );
}

// `wrap` mounts the metrics root above the tree, which is what times the first
// render. It has to sit outside `RootLayout` rather than inside its JSX so the
// measurement starts before any provider below renders.
export default wrapReportingRoot(RootLayout);

function AppAlertProvider({ children }: PropsWithChildren) {
  const { t } = useTranslation();

  return (
    <Alert.Provider labels={{ cancel: t('common.cancel'), ok: t('common.ok') }}>
      {children}
    </Alert.Provider>
  );
}

function BootstrapStartupCoordinator({ children }: PropsWithChildren) {
  const bootstrapState = useAppBootstrapState();

  return (
    <StartupCoordinator bootstrapReady={bootstrapState.status !== 'loading'}>
      <DeferredPostReadyTrigger />
      {children}
    </StartupCoordinator>
  );
}

function DeferredPostReadyTrigger() {
  // PostReady initializes the Agent Host, which must accept the first send right after launch.
  const coverVisible = useStartupCoverVisible();
  return <AppBootstrapPostReady ready={!coverVisible} />;
}

type PostSplashOverlayComponents = {
  BackupDialog: typeof import('@/frontend/appShell/backup').BackupDialog;
  CloudAmdReturnBridge: typeof import('@/frontend/appShell/cloud').CloudAmdReturnBridge;
  CloudSubscriptionSheetHost: typeof import('@/frontend/appShell/cloud').CloudSubscriptionSheetHost;
  McpInteractionDialog: typeof import('@/frontend/appShell/mcp').McpInteractionDialog;
  RestoreOutcomeNotice: typeof import('@/frontend/appShell/backup').RestoreOutcomeNotice;
  SshAuthenticationDialog: typeof import('@/frontend/appShell/ssh').SshAuthenticationDialog;
};

let cachedPostSplashOverlays: PostSplashOverlayComponents | undefined;

function getPostSplashOverlayComponents(): PostSplashOverlayComponents {
  if (!cachedPostSplashOverlays) {
    /* eslint-disable @typescript-eslint/no-require-imports -- defer non-startup overlays past splash exit */
    const backup =
      require('@/frontend/appShell/backup') as typeof import('@/frontend/appShell/backup');
    const cloud =
      require('@/frontend/appShell/cloud') as typeof import('@/frontend/appShell/cloud');
    const mcp = require('@/frontend/appShell/mcp') as typeof import('@/frontend/appShell/mcp');
    const ssh = require('@/frontend/appShell/ssh') as typeof import('@/frontend/appShell/ssh');
    /* eslint-enable @typescript-eslint/no-require-imports */
    cachedPostSplashOverlays = {
      BackupDialog: backup.BackupDialog,
      CloudAmdReturnBridge: cloud.CloudAmdReturnBridge,
      CloudSubscriptionSheetHost: cloud.CloudSubscriptionSheetHost,
      McpInteractionDialog: mcp.McpInteractionDialog,
      RestoreOutcomeNotice: backup.RestoreOutcomeNotice,
      SshAuthenticationDialog: ssh.SshAuthenticationDialog,
    };
  }
  return cachedPostSplashOverlays;
}

function PostSplashOverlays() {
  const isReady = useAfterStartupIdle(300);
  if (!isReady) return null;
  const {
    BackupDialog,
    CloudAmdReturnBridge,
    CloudSubscriptionSheetHost,
    McpInteractionDialog,
    RestoreOutcomeNotice,
    SshAuthenticationDialog,
  } = getPostSplashOverlayComponents();
  return (
    <>
      <CloudAmdReturnBridge />
      <CloudSubscriptionSheetHost />
      <RestoreOutcomeNotice />
      <BackupDialog />
      <McpInteractionDialog />
      <SshAuthenticationDialog />
    </>
  );
}

function RootStack() {
  const [backgroundColor, foregroundColor] = useThemeColor(['background', 'foreground']);
  const isAndroid = Platform.OS === 'android';

  return (
    <Stack
      screenOptions={{
        ...headerScreenOptions,
        headerStyle: getRootHeaderStyle(backgroundColor),
        headerTransparent: isLiquidGlassAvailable,
        headerTintColor: foregroundColor,
      }}
    >
      <Stack.Screen name="(drawer)" options={{ headerShown: false }} />
      <Stack.Screen name="onboarding" options={{ headerShown: false }} />
      <Stack.Screen
        name="subscription"
        getId={() => 'subscription'}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="login"
        getId={() => 'login'}
        options={({ route }) => ({
          headerShown: false,
          animation:
            (route.params as { purpose?: string } | undefined)?.purpose === 'expired'
              ? 'none'
              : undefined,
        })}
      />
      <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
      <Stack.Screen name="auth/private-callback/[state]" options={{ headerShown: false }} />
      <Stack.Screen name="home" options={{ headerShown: false }} />
      <Stack.Screen
        name="search"
        options={{
          animation: 'fade_from_bottom',
          animationDuration: APP_SEARCH_TRANSITION_DURATION_MS,
          contentStyle: isAndroid ? { backgroundColor } : undefined,
          headerShown: false,
          // Keep the source fragment attached during Android search round trips.
          presentation: isAndroid ? 'transparentModal' : 'card',
        }}
      />
      <Stack.Screen
        // Reopening the file already on top reuses it, so a repeated tap cannot stack a copy.
        getId={({ params }) => {
          const fileEntryId = getSingleRouteParam(params?.fileEntryId);
          const imageEditRequestId = getSingleRouteParam(params?.imageEditRequestId);
          return imageEditRequestId ? `${fileEntryId}:${imageEditRequestId}` : fileEntryId;
        }}
        name="files/[fileEntryId]"
        options={{ headerTransparent: false }}
      />
      <Stack.Screen name="share-destination" options={{ headerTransparent: false }} />
      <Stack.Screen name="mermaid-diagram" options={{ headerTransparent: false }} />
      <Stack.Screen name="edit-reply" options={{ headerTransparent: false }} />
      <Stack.Screen name="uu-remote/callback" options={{ headerShown: false, animation: 'none' }} />
      <Stack.Screen
        name="share"
        options={{
          contentStyle: { backgroundColor: 'transparent' },
          headerShown: false,
          presentation: 'transparentModal',
          animation: 'none',
          gestureEnabled: false,
        }}
      />
    </Stack>
  );
}
