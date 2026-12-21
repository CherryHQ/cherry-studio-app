import {
  type MenuItem,
  BottomSheet,
  SheetContent,
  Button,
  FloatingPreviewDock,
  type FloatingPreviewDockProps,
  type FloatingPreviewDockToolbarLabels,
  Typography,
  useComposerExpansion,
  useToast,
} from '@cherrystudio/ui/components';
import { toolbarMetrics, useHeaderInset } from '@cherrystudio/ui/layout';
import { useIsFocused } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Fragment, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useManualControlLease, usePhoneControl } from '@/frontend/hooks/phoneControl';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PhoneControlPauseDetail, PhoneControlState } from '@/shared/contracts/phoneControl';

import {
  type PhoneControlPreviewMetricsEvent,
  PhoneControlPreviewView,
} from '../../../../../../modules/phone-control';
import { PhoneControlConfirmationSheet } from './PhoneControlConfirmationSheet';

type PhoneControlOverlayProps = {
  agentId?: string;
  sessionId?: string;
  composerHeight?: FloatingPreviewDockProps['composerHeight'];
};

export function PhoneControlOverlay({
  agentId,
  sessionId,
  composerHeight,
}: PhoneControlOverlayProps) {
  const { t } = useTranslation();
  const isFocused = useIsFocused();
  const phone = usePhoneControl();
  const { state } = phone;
  const ownSession = !state.conversationId || state.conversationId === sessionId;
  if (state.voiceResult && ownSession && state.voiceResult.agentId === agentId) {
    return (
      <BottomSheet
        title={t('phoneControl.overlay.completed')}
        open={isFocused}
        onClose={() => phone.setPipState('closed')}
        size="content"
      >
        <SheetContent.Fields layout="editor">
          <Typography.Body selectable>{state.voiceResult.summary}</Typography.Body>
        </SheetContent.Fields>
      </BottomSheet>
    );
  }
  const notice = taskNotice(state);
  const active =
    state.status === 'running' ||
    state.status === 'paused' ||
    state.status === 'waiting_user' ||
    state.status === 'confirming' ||
    state.status === 'completed' ||
    (state.status === 'error' && state.mode === 'virtual_display' && state.displayId != null);
  const showPip =
    (ownSession && (active || !!notice)) || state.pauseReason === 'confirmation_timeout';
  if (!showPip && !state.pendingConfirmation) return null;

  const appLabel =
    state.targetAppLabel ??
    state.targetPackageName ??
    t('phoneControl.overlay.app', 'Phone screen');

  return (
    <Fragment key={state.mode === 'virtual_display' ? state.displayId : state.taskId}>
      {showPip ? (
        <PhoneControlPip
          appLabel={appLabel}
          composerHeight={composerHeight}
          isFocused={isFocused}
          phone={phone}
          notice={notice}
        />
      ) : null}
      <PhoneControlConfirmationSheet
        appLabel={appLabel}
        confirmation={state.pendingConfirmation}
        taskGoal={ownSession ? null : state.goal}
        isFocused={isFocused}
        onRespond={phone.respondToConfirmation}
      />
    </Fragment>
  );
}

function taskNotice(state: PhoneControlState) {
  if (state.status === 'stopped' && state.pauseReason === 'confirmation_timeout')
    return 'phoneControl.confirmation.timeout';
  if (state.status === 'error') {
    if (state.errorMessage === 'vision_model_unavailable')
      return 'phoneControl.visionModel.checkSelection';
    if (state.errorMessage === 'vision_model_not_multimodal')
      return 'phoneControl.visionModel.requiresImages';
  }
  return null;
}

const PAUSE_DETAIL_KEYS = {
  accessibility_required: 'phoneControl.setup.accessibility.description',
  screen_unavailable: 'phoneControl.overlay.screenUnavailable',
  keep_alive_failed: 'phoneControl.overlay.keepAliveFailed',
  return_to_app: 'phoneControl.overlay.returnToApp',
  virtual_display_conflict: 'phoneControl.overlay.displayConflict',
} as const satisfies Record<PhoneControlPauseDetail, string>;

function pauseMessage(state: PhoneControlState) {
  if (state.pauseDetail) return PAUSE_DETAIL_KEYS[state.pauseDetail];
  if (state.pauseReason === 'shell_disconnected') return 'phoneControl.overlay.reconnect';
  if (state.pauseReason === 'app_conflict')
    return state.mode === 'virtual_display'
      ? 'phoneControl.overlay.displayConflict'
      : 'phoneControl.overlay.returnToApp';
  return null;
}

function PhoneControlPip({
  appLabel,
  composerHeight,
  isFocused,
  phone,
  notice,
}: {
  appLabel: string;
  composerHeight?: FloatingPreviewDockProps['composerHeight'];
  isFocused: boolean;
  phone: ReturnType<typeof usePhoneControl>;
  notice: ReturnType<typeof taskNotice>;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const expansion = useComposerExpansion();
  const headerHeight = useHeaderHeight();
  const { top } = useSafeAreaInsets();
  const topInset = useHeaderInset(headerHeight, 'overlay') || top + toolbarMetrics.rowHeight;
  const { isRunning, run } = useAsyncAction();
  const { state, setPipState } = phone;
  const { pendingConfirmation, pipState, status } = state;
  const finished = status === 'completed' || status === 'error';
  const hasDisplay = state.mode === 'virtual_display' && state.displayId != null;
  const waiting = status === 'waiting_user';
  const redacted = Boolean(state.previewRedacted);
  const manualControl = Boolean(state.manualControl) && !redacted;
  const needsAttention = (waiting || status === 'paused') && !manualControl;
  const [frameAspect, setFrameAspect] = useState<number | null>(null);
  const ownedManualRef = useRef(false);

  const pipVisible = isFocused && !expansion?.state.isPresented && !pendingConfirmation;
  const expanded = pipVisible && !notice && pipState === 'expanded';
  const activeDisplay = hasDisplay && !finished;
  // Never allow blind direct touch on redacted screens or while the target task is handed off to the main screen.
  const canManualControl =
    activeDisplay &&
    !redacted &&
    !state.handedOffToMain &&
    PhoneControlPreviewView != null &&
    status !== 'confirming' &&
    Boolean(phone.beginManualControl && phone.endManualControl);

  const releaseOwnedManualControl = useCallback(() => {
    if (!ownedManualRef.current) return;
    ownedManualRef.current = false;
    // Preserve any prior paused/waiting_user state when passively collapsing or leaving the screen.
    void phone.endManualControl?.({ resume: false }).catch(() => {});
  }, [phone]);

  // Hand control back when the PiP collapses, hides, redacts, or loses screen focus.
  useManualControlLease(expanded && !redacted, releaseOwnedManualControl);

  const collapse = useCallback(() => {
    releaseOwnedManualControl();
    setPipState('collapsed');
  }, [releaseOwnedManualControl, setPipState]);

  const hide = useCallback(() => {
    releaseOwnedManualControl();
    setPipState('closed');
  }, [releaseOwnedManualControl, setPipState]);

  const startManualControl = useCallback(async () => {
    if (!canManualControl || manualControl || !phone.beginManualControl) return;
    const outcome = await run(phone.beginManualControl);
    if (outcome.status === 'completed' && outcome.value) {
      ownedManualRef.current = true;
    } else if (outcome.status === 'failed' || outcome.status === 'completed') {
      toast.show({
        label: t('phoneControl.overlay.actionFailed', 'Could not change the phone task'),
        variant: 'danger',
      });
    }
  }, [canManualControl, manualControl, phone.beginManualControl, run, t, toast]);

  const toggleManualControl = useCallback(async () => {
    if (manualControl) {
      ownedManualRef.current = false;
      const outcome = await run(
        () => phone.endManualControl?.({ resume: true }) ?? Promise.resolve(),
      );
      if (outcome.status === 'failed') {
        toast.show({
          label: t('phoneControl.overlay.actionFailed', 'Could not change the phone task'),
          variant: 'danger',
        });
      }
      return;
    }
    await startManualControl();
  }, [manualControl, phone, run, startManualControl, t, toast]);

  const toggleSound = useCallback(() => {
    void phone.toggleAudioMute?.().catch(() => {});
  }, [phone]);

  const sendVirtualBack = useCallback(() => {
    void phone.sendVirtualBackKey?.().catch(() => {});
  }, [phone]);

  const handleFrameMetrics = useCallback((event: PhoneControlPreviewMetricsEvent) => {
    const { width, height } = event.nativeEvent;
    if (width > 0 && height > 0) {
      const next = height / width;
      setFrameAspect((prev) => (prev != null && Math.abs(prev - next) < 0.01 ? prev : next));
    }
  }, []);

  const canUseMainScreen =
    waiting &&
    !!state.targetPackageName &&
    (state.pauseReason === 'app_conflict' || state.pauseReason === 'shell_disconnected');
  const message = pauseMessage(state);
  const needsHandoff =
    waiting &&
    state.mode === 'virtual_display' &&
    state.displayId !== null &&
    !state.handedOffToMain &&
    !canUseMainScreen &&
    Boolean(state.targetPackageName);
  const canResume = status === 'paused' || (waiting && !needsHandoff);
  const taskActionLabel = needsHandoff
    ? t('phoneControl.overlay.bringToFront', 'Bring app to front')
    : canResume
      ? t('phoneControl.overlay.resume', 'Resume')
      : t('phoneControl.overlay.takeOver', 'Take over');

  const runTaskAction = async (onMainScreen = false) => {
    const outcome = await run(async () => {
      if (onMainScreen) return phone.resumeOnMainScreen();
      if (canResume) {
        ownedManualRef.current = false;
        return phone.resumeTask();
      }
      if (state.targetPackageName) return phone.bringTargetAppToForeground();
      await phone.pauseTask();
      return true;
    });
    if (outcome.status === 'failed' || (outcome.status === 'completed' && !outcome.value)) {
      toast.show({
        label: t('phoneControl.overlay.actionFailed', 'Could not change the phone task'),
        variant: 'danger',
      });
    } else if (outcome.status === 'completed' && expanded) {
      setPipState('collapsed');
    }
  };

  const stop = async () => {
    ownedManualRef.current = false;
    const outcome = await run(phone.stopTask);
    if (outcome.status === 'failed') {
      toast.show({
        label: t('phoneControl.overlay.stopFailed', 'Could not stop the phone task'),
        variant: 'danger',
      });
    }
  };

  const anchor = {
    hidden: !pipVisible,
    topInset,
    ...(composerHeight
      ? {
          composerHeight,
          dockLift: expansion?.meta.dockLift,
        }
      : {}),
  };

  if (notice) {
    return pipState === 'closed' ? null : (
      <FloatingPreviewDock
        {...anchor}
        variant="notice"
        message={t(notice)}
        closeLabel={t('common.close')}
        onClose={hide}
      />
    );
  }

  if (pipState === 'closed') {
    if (finished && !hasDisplay) return null;
    return (
      <FloatingPreviewDock
        {...anchor}
        variant="pill"
        label={needsAttention ? t('phoneControl.overlay.needsYou') : t('phoneControl.overlay.show')}
        tone={needsAttention ? 'warning' : undefined}
        onPress={collapse}
        testID="phone-control-pip-closed"
      />
    );
  }

  const canTakeOver = status === 'running' && !!state.targetPackageName && !canManualControl;
  const nativePreviewSlot =
    PhoneControlPreviewView != null &&
    state.mode === 'virtual_display' &&
    (hasDisplay || finished) ? (
      <PhoneControlPreviewView
        displayId={state.displayId}
        expanded={expanded}
        fallbackBase64={!hasDisplay && finished ? state.latestScreenshotBase64 : null}
        interactive={expanded && manualControl && !redacted}
        onFrameMetrics={handleFrameMetrics}
        onTapToTakeOver={
          expanded && canManualControl && !manualControl
            ? () => void startManualControl()
            : undefined
        }
        redacted={redacted}
        retainLastFrame={!redacted}
        tapToTakeOver={expanded && canManualControl && !manualControl}
        testID="phone-control-native-preview"
      />
    ) : undefined;

  const toolbarLabels: FloatingPreviewDockToolbarLabels = {
    back: t('phoneControl.overlay.action.back', 'Back'),
    more: t('common.more'),
    hide: t('phoneControl.overlay.hide', 'Hide screen'),
    controlStart: t('phoneControl.overlay.manualControlStart', 'Direct control'),
    controlResume: t('phoneControl.overlay.manualControlResume', 'Hand back'),
    smaller: t('phoneControl.overlay.sizeSmaller', 'Smaller'),
    larger: t('phoneControl.overlay.sizeLarger', 'Larger'),
    reset: t('phoneControl.overlay.sizeReset', 'Reset size'),
  };

  const card = {
    ...anchor,
    frameAspect,
    tone: needsAttention ? ('warning' as const) : undefined,
    preview: {
      previewSlot: nativePreviewSlot,
      screenshotBase64: state.latestScreenshotBase64,
      accessibilityLabel: t('phoneControl.overlay.preview', 'Current phone screen'),
      unavailableLabel: t('phoneControl.overlay.noPreview', 'Screen preview unavailable'),
      action: canTakeOver
        ? {
            label: t('phoneControl.overlay.tapToTakeOver'),
            disabled: isRunning,
            onPress: () => void runTaskAction(),
            testID: 'phone-control-preview-takeover',
          }
        : undefined,
    },
  };

  if (!expanded) {
    return (
      <FloatingPreviewDock
        {...card}
        variant="collapsed"
        expandLabel={t('phoneControl.overlay.expand', 'Expand {{app}} screen', { app: appLabel })}
        onExpand={() => setPipState('expanded')}
        testID="phone-control-pip-collapsed"
      />
    );
  }

  const menuItems: MenuItem[] = [
    ...(activeDisplay && phone.toggleAudioMute
      ? [
          {
            id: 'sound',
            label:
              state.audioMuted === false
                ? t('phoneControl.overlay.mute')
                : t('phoneControl.overlay.unmute'),
            onPress: toggleSound,
          },
        ]
      : []),
    ...(finished && hasDisplay
      ? [
          {
            id: 'close-display',
            label: t('phoneControl.overlay.closeDisplay'),
            onPress: () => void stop(),
            disabled: isRunning,
            destructive: true,
          },
        ]
      : []),
    ...(status === 'running'
      ? [
          {
            id: 'take-over',
            label: state.targetPackageName
              ? t('phoneControl.overlay.bringToFront')
              : taskActionLabel,
            onPress: () => void runTaskAction(),
            disabled: isRunning,
          },
        ]
      : []),
  ];
  const failedStep = state.recentSteps?.at(-1);
  return (
    <FloatingPreviewDock
      {...card}
      closeLabel={t('phoneControl.overlay.collapse')}
      manualControl={manualControl}
      onBack={manualControl && phone.sendVirtualBackKey ? sendVirtualBack : undefined}
      onCollapse={collapse}
      onHide={hide}
      onToggleManualControl={canManualControl ? () => void toggleManualControl() : undefined}
      testID="phone-control-pip-expanded"
      toolbarLabels={toolbarLabels}
      variant="expanded"
      menuItems={menuItems}
      stop={
        finished
          ? undefined
          : {
              label: t('phoneControl.overlay.stop'),
              disabled: isRunning,
              onPress: () => void stop(),
            }
      }
      attention={
        needsAttention ? (
          <>
            {message ? <Typography.Caption>{t(message)}</Typography.Caption> : null}
            {failedStep?.failed ? (
              <Typography.Caption tone="warning">
                {t('phoneControl.overlay.stepFailed', {
                  action: t(...STEP_ACTION_KEYS[failedStep.action]),
                })}
              </Typography.Caption>
            ) : null}
            {canUseMainScreen ? (
              <Button
                disabled={isRunning}
                onPress={() => void runTaskAction(true)}
                size="sm"
                testID="phone-control-resume-main"
              >
                <Button.Label>{t('phoneControl.overlay.resumeMain')}</Button.Label>
              </Button>
            ) : (
              <Button disabled={isRunning} onPress={() => void runTaskAction()} size="sm">
                <Button.Label>{taskActionLabel}</Button.Label>
              </Button>
            )}
          </>
        ) : undefined
      }
    />
  );
}

const STEP_ACTION_KEYS = {
  tap: ['phoneControl.overlay.action.tap', 'Tap'],
  double_tap: ['phoneControl.overlay.action.doubleTap', 'Double tap'],
  tap_ref: ['phoneControl.overlay.action.tap', 'Tap'],
  long_press: ['phoneControl.overlay.action.longPress', 'Long press'],
  swipe: ['phoneControl.overlay.action.swipe', 'Swipe'],
  input_text: ['phoneControl.overlay.action.inputText', 'Enter text'],
  clear_text: ['phoneControl.overlay.action.clearText', 'Clear text'],
  press_key: ['phoneControl.overlay.action.pressKey', 'Press key'],
  back: ['phoneControl.overlay.action.back', 'Back'],
  home: ['phoneControl.overlay.action.home', 'Home'],
  recents: ['phoneControl.overlay.action.recents', 'Recent apps'],
  launch_app: ['phoneControl.overlay.action.launchApp', 'Open app'],
  wait: ['phoneControl.overlay.action.wait', 'Wait'],
} as const;
