import {
  KeyboardProvider,
  useScreenOrientation,
  useStackAppearance,
  routeOptions,
} from '@cherrystudio/ui/layout';
import {
  Alert,
  BottomSheetProvider,
  OverlayNavigationProvider,
  Portal,
  Toast,
  NavigationFrame,
} from '@cherrystudio/ui/shell';

import '../frontend/styles/global.css';
import '@/bootstrap/preboot/abortSignal';
import '@/bootstrap/preboot/blob';
import '@/bootstrap/preboot/promise';
import '@/bootstrap/preboot/webCrypto';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { type PropsWithChildren, use } from 'react';
import { Platform } from 'react-native';

import {
  AppBootstrapGate,
  AppBootstrapPostReady,
  AppBootstrapProvider,
  createRecoveryDiagnosticsUploader,
  useAppBootstrapState,
} from '@/bootstrap';
import { AccountSessionGate, OrganizationLockAppearance } from '@/frontend/appShell/account';
import { AppearancePreferenceObserver } from '@/frontend/appShell/appearance';
import { AppUpdateProvider } from '@/frontend/appShell/appUpdate';
import { RequiredUpdateContext } from '@/frontend/appShell/appUpdate/requiredUpdate';
import { BackgroundActivityBridge } from '@/frontend/appShell/backgroundActivity';
import { ConversationProvider } from '@/frontend/appShell/conversation';
import { FeatureGuideProvider } from '@/frontend/appShell/featureGuide';
import { FeedbackCaptureProvider, FeedbackHintProvider } from '@/frontend/appShell/feedback';
import { HapticsPreferenceObserver } from '@/frontend/appShell/haptics';
import { RouteHeaderProvider } from '@/frontend/appShell/header';
import { NavigationThemeProvider, useFirstUseAdmission } from '@/frontend/appShell/navigation';
import { AppStatusBar, BackgroundKeyboardDismissBridge } from '@/frontend/appShell/navigationShell';
import { configureReporting, wrapReportingRoot } from '@/frontend/appShell/observability';
import { PrivacyConsentGate, usePrivacyConsentPending } from '@/frontend/appShell/privacy';
import { AppErrorBoundary } from '@/frontend/appShell/recovery';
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
import { useI18n } from '@/frontend/i18n';
import { LanguagePreferenceObserver } from '@/frontend/i18n/runtime';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

// Hold the native launch screen until bootstrap and initial content are ready.
void SplashScreen.preventAutoHideAsync().catch(() => {});

// The router integration has to be live before the first screen mounts, so this
// runs at module scope alongside the splash screen hold rather than in an effect.
configureReporting('layout');

function resolveRenderFailureDiagnostics() {
  return createRecoveryDiagnosticsUploader('render_failed');
}

function RootLayout() {
  return (
    <NavigationFrame.Root>
      {/* iOS warmup focuses and removes a hidden input on the startup main thread. */}
      <KeyboardProvider preload={Platform.OS !== 'ios'}>
        <Portal.Provider>
          <OverlayNavigationProvider>
            <Portal.AccessibilityBoundary>
              <Toast.Provider>
                <QueryProvider>
                  <AppBootstrapProvider deferPostReady>
                    <BootstrapStartupCoordinator>
                      <AppBootstrapGate>
                        <StartupRouteReadyReporter>
                          {/* Inside the reporter so a failed first render still lays out and ends startup. */}
                          <AppErrorBoundary
                            resolveReportDiagnostics={resolveRenderFailureDiagnostics}
                          >
                            <NavigationThemeProvider>
                              <AppStatusBar />
                              <BackgroundKeyboardDismissBridge />
                              <OrganizationLockAppearance>
                                <AppAlertProvider>
                                  <BottomSheetProvider>
                                    <RouteHeaderProvider rootAction="back">
                                      <AppUpdateProvider>
                                        <BackgroundActivityBridge />
                                        <AppearancePreferenceObserver />
                                        <HapticsPreferenceObserver />
                                        <LanguagePreferenceObserver />
                                        <MarkdownClipboardFeedback />
                                        <UuRemoteCallbackBridge />
                                        {/* Before the navigator, so opaque screens cover the renderer page. */}
                                        <MermaidRendererHost />
                                        <AppFeatureGuideProvider>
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
                                        </AppFeatureGuideProvider>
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
        </Portal.Provider>
      </KeyboardProvider>
    </NavigationFrame.Root>
  );
}

// `wrap` mounts the metrics root above the tree, which is what times the first
// render. It has to sit outside `RootLayout` rather than inside its JSX so the
// measurement starts before any provider below renders.
export default wrapReportingRoot(RootLayout);

function AppAlertProvider({ children }: PropsWithChildren) {
  const { t } = useI18n();

  return (
    <Alert.Provider labels={{ cancel: t('common.cancel'), ok: t('common.ok') }}>
      {children}
    </Alert.Provider>
  );
}

const APP_RELEASE_VERSION =
  Application.nativeApplicationVersion?.trim() || Constants.expoConfig?.version?.trim() || null;

function AppFeatureGuideProvider({ children }: PropsWithChildren) {
  const isStartupIdle = useAfterStartupIdle(300);
  const admission = useFirstUseAdmission();
  const isPrivacyPending = usePrivacyConsentPending();
  const isRequiredUpdate = use(RequiredUpdateContext);

  return (
    <FeatureGuideProvider
      admission={{
        currentVersion: APP_RELEASE_VERSION,
        isAdmitted: admission === 'admitted',
        isBlockingGateActive: isPrivacyPending || isRequiredUpdate,
        isInFirstUseFlow: admission === 'new' || admission === 'resume',
        isStartupIdle,
      }}
    >
      {children}
    </FeatureGuideProvider>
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
  NotificationSync: typeof import('@/frontend/appShell/notifications').NotificationSync;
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
    const notifications =
      require('@/frontend/appShell/notifications') as typeof import('@/frontend/appShell/notifications');
    const ssh = require('@/frontend/appShell/ssh') as typeof import('@/frontend/appShell/ssh');
    /* eslint-enable @typescript-eslint/no-require-imports */
    cachedPostSplashOverlays = {
      BackupDialog: backup.BackupDialog,
      CloudAmdReturnBridge: cloud.CloudAmdReturnBridge,
      CloudSubscriptionSheetHost: cloud.CloudSubscriptionSheetHost,
      McpInteractionDialog: mcp.McpInteractionDialog,
      NotificationSync: notifications.NotificationSync,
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
    NotificationSync,
    RestoreOutcomeNotice,
    SshAuthenticationDialog,
  } = getPostSplashOverlayComponents();
  return (
    <>
      <NotificationSync />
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
  const appearance = useStackAppearance();
  const landscapeOrientation = useScreenOrientation('allow-landscape');

  return (
    <Stack screenOptions={appearance.root}>
      <Stack.Screen name="(drawer)" options={appearance.hidden} />
      <Stack.Screen name="onboarding" options={appearance.onboarding} />
      <Stack.Screen name="subscription" getId={() => 'subscription'} options={appearance.hidden} />
      <Stack.Screen
        name="login"
        getId={() => 'login'}
        options={({ route }) =>
          (route.params as { purpose?: string } | undefined)?.purpose === 'expired'
            ? appearance.lockedInstant
            : appearance.hidden
        }
      />
      <Stack.Screen name="auth/callback" options={appearance.instant} />
      <Stack.Screen name="auth/private-callback/[state]" options={appearance.instant} />
      <Stack.Screen name="oauth/callback" options={appearance.instant} />
      <Stack.Screen name="home" options={appearance.hidden} />
      <Stack.Screen name="search" options={appearance.search} />
      <Stack.Screen
        // Reopening the file already on top reuses it, so a repeated tap cannot stack a copy.
        getId={({ params }) => {
          const fileEntryId = getSingleRouteParam(params?.fileEntryId);
          const imageEditRequestId = getSingleRouteParam(params?.imageEditRequestId);
          return imageEditRequestId ? `${fileEntryId}:${imageEditRequestId}` : fileEntryId;
        }}
        name="files/[fileEntryId]"
        options={{ ...routeOptions.opaqueHeader, orientation: landscapeOrientation }}
      />
      <Stack.Screen name="share-destination" options={routeOptions.opaqueHeader} />
      <Stack.Screen
        name="mermaid-diagram"
        options={{ ...routeOptions.opaqueHeader, orientation: landscapeOrientation }}
      />
      <Stack.Screen name="edit-reply" options={routeOptions.opaqueHeader} />
      <Stack.Screen name="uu-remote/callback" options={appearance.instant} />
      <Stack.Screen name="share" options={appearance.hostOverlay} />
    </Stack>
  );
}
