import {
  Button,
  FloatingPreviewDock,
  type FloatingPreviewDockProps,
  Typography,
  useComposerExpansion,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useIsFocused } from 'expo-router';
import { Fragment, useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { usePhoneControl } from '@/frontend/hooks/phoneControl';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PhoneControlPauseDetail, PhoneControlState } from '@/shared/contracts/phoneControl';

import { PhoneControlConfirmationSheet } from './PhoneControlConfirmationSheet';

type PhoneControlOverlayProps = {
  sessionId?: string;
  composerHeight?: FloatingPreviewDockProps['composerHeight'];
};

export function PhoneControlOverlay({ sessionId, composerHeight }: PhoneControlOverlayProps) {
  const { t } = useTranslation();
  const isFocused = useIsFocused();
  const phone = usePhoneControl();
  const { state } = phone;
  const ownSession = !state.conversationId || state.conversationId === sessionId;
  const notice = taskNotice(state);
  const active =
    state.status === 'running' ||
    state.status === 'paused' ||
    state.status === 'waiting_user' ||
    state.status === 'confirming';
  const showPip =
    (ownSession && (active || !!notice)) || state.pauseReason === 'confirmation_timeout';
  if (!showPip && !state.pendingConfirmation) return null;

  const appLabel =
    state.targetAppLabel ??
    state.targetPackageName ??
    t('phoneControl.overlay.app', 'Phone screen');

  return (
    <Fragment key={state.taskId}>
      {showPip ? (
        <AgentPip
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

function AgentPip({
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
  const { isRunning, run } = useAsyncAction();
  const { state, setPipState } = phone;
  const { pendingConfirmation, pipState, status } = state;
  const waiting = status === 'waiting_user';

  const collapse = useCallback(() => setPipState('collapsed'), [setPipState]);
  const pipVisible = isFocused && !expansion?.state.isPresented && !pendingConfirmation;
  const expanded = pipVisible && !notice && pipState === 'expanded';
  useFocusedBackPress(collapse, expanded);

  const canUseMainScreen =
    waiting &&
    !!state.targetPackageName &&
    (state.pauseReason === 'app_conflict' || state.pauseReason === 'shell_disconnected');
  const message = pauseMessage(state);
  const needsHandoff =
    waiting &&
    state.mode === 'virtual_display' &&
    state.displayId !== null &&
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
      if (canResume) return phone.resumeTask();
      if (state.targetPackageName) return phone.bringTargetAppToForeground();
      await phone.pauseTask();
      return true;
    });
    if (outcome.status === 'failed' || (outcome.status === 'completed' && !outcome.value)) {
      toast.show({
        label: t('phoneControl.overlay.actionFailed', 'Could not change the phone task'),
        variant: 'danger',
      });
    }
  };

  const stop = async () => {
    const outcome = await run(phone.stopTask);
    if (outcome.status === 'failed') {
      toast.show({
        label: t('phoneControl.overlay.stopFailed', 'Could not stop the phone task'),
        variant: 'danger',
      });
    }
  };
  if (!pipVisible) return null;

  const anchor = composerHeight
    ? {
        composerHeight,
        dockLift: expansion?.meta.dockLift,
        editorMorphing: expansion?.meta.editorMorphing,
      }
    : {};
  const close = () => setPipState('closed');
  if (notice) {
    return pipState === 'closed' ? null : (
      <FloatingPreviewDock
        {...anchor}
        variant="notice"
        message={t(notice)}
        closeLabel={t('common.close')}
        onClose={close}
      />
    );
  }
  if (pipState === 'closed') {
    return (
      <FloatingPreviewDock
        {...anchor}
        variant="pill"
        label={
          waiting
            ? t('phoneControl.overlay.needsYou', 'Needs you')
            : t('phoneControl.overlay.show', 'Show screen')
        }
        tone={waiting ? 'warning' : undefined}
        onPress={collapse}
        testID="phone-control-pip-closed"
      />
    );
  }

  const canTakeOver = status === 'running' && !!state.targetPackageName;
  const card = {
    ...anchor,
    title: appLabel,
    closeLabel: t('phoneControl.overlay.hide', 'Hide screen'),
    onClose: close,
    countLabel:
      state.maxSteps == null
        ? String(state.stepCount)
        : t('phoneControl.overlay.stepProgress', '{{step}}/{{max}}', {
            step: state.stepCount,
            max: state.maxSteps,
          }),
    preview: {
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

  return (
    <FloatingPreviewDock
      {...card}
      variant="expanded"
      onCollapse={collapse}
      testID="phone-control-pip-expanded"
      status={
        <Typography.Compact emphasis="medium" tone={waiting ? 'warning' : 'default'}>
          {waiting
            ? t('phoneControl.overlay.needsYou', 'Needs you')
            : status === 'paused'
              ? t('phoneControl.overlay.paused', 'Paused')
              : t('phoneControl.overlay.progress', 'In progress')}
        </Typography.Compact>
      }
      actions={
        <>
          {canUseMainScreen ? (
            <Button
              disabled={isRunning}
              onPress={() => void runTaskAction(true)}
              size="xs"
              testID="phone-control-resume-main"
            >
              <Button.Label>{t('phoneControl.overlay.resumeMain')}</Button.Label>
            </Button>
          ) : null}
          <Button onPress={collapse} size="xs" variant="secondary">
            <Button.Label>{t('phoneControl.overlay.collapse', 'Collapse')}</Button.Label>
          </Button>
          <Button
            disabled={isRunning || status === 'confirming'}
            onPress={() => void runTaskAction()}
            variant={canUseMainScreen ? 'secondary' : 'default'}
            size="xs"
          >
            <Button.Label>{taskActionLabel}</Button.Label>
          </Button>
          <Button disabled={isRunning} onPress={() => void stop()} size="xs" variant="secondary">
            <Button.Label>{t('phoneControl.overlay.stop', 'Stop')}</Button.Label>
          </Button>
        </>
      }
    >
      {message || state.currentActionLabel ? (
        <Typography.Compact>{message ? t(message) : state.currentActionLabel}</Typography.Compact>
      ) : null}
      {state.recentSteps.length > 0 ? <RecentSteps steps={state.recentSteps} /> : null}
    </FloatingPreviewDock>
  );
}

const STEP_ACTION_KEYS = {
  tap: ['phoneControl.overlay.action.tap', 'Tap'],
  long_press: ['phoneControl.overlay.action.longPress', 'Long press'],
  swipe: ['phoneControl.overlay.action.swipe', 'Swipe'],
  input_text: ['phoneControl.overlay.action.inputText', 'Enter text'],
  back: ['phoneControl.overlay.action.back', 'Back'],
  home: ['phoneControl.overlay.action.home', 'Home'],
  recents: ['phoneControl.overlay.action.recents', 'Recent apps'],
  launch_app: ['phoneControl.overlay.action.launchApp', 'Open app'],
  wait: ['phoneControl.overlay.action.wait', 'Wait'],
} as const;

function RecentSteps({ steps }: { steps: PhoneControlState['recentSteps'] }) {
  const { t } = useTranslation();
  return (
    <ContentStack gap="tight">
      <Typography.Caption emphasis="medium">
        {t('phoneControl.overlay.recentSteps', 'Recent steps')}
      </Typography.Caption>
      {steps.slice(-3).map(({ action, detail, failed, stepIndex }) => {
        const [key, fallback] = STEP_ACTION_KEYS[action];
        return (
          <Typography.Caption key={stepIndex} numberOfLines={2}>
            {failed
              ? t('phoneControl.overlay.stepFailed', { action: t(key, fallback) })
              : action === 'launch_app'
                ? t(key, fallback)
                : detail || t(key, fallback)}
          </Typography.Caption>
        );
      })}
    </ContentStack>
  );
}
