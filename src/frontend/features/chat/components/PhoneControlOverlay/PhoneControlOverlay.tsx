import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  Button,
  composerContentGap,
  Image,
  useComposerExpansion,
  useToast,
} from '@cherrystudio/ui/components';
import { useIsFocused } from 'expo-router';
import { Fragment, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { usePhoneControl } from '@/frontend/hooks/phoneControl';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PhoneControlPauseDetail, PhoneControlState } from '@/shared/contracts/phoneControl';

import { PhoneControlConfirmationSheet } from './PhoneControlConfirmationSheet';

type PhoneControlOverlayProps = {
  sessionId?: string;
  composerHeight?: SharedValue<number>;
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
  composerHeight?: SharedValue<number>;
  isFocused: boolean;
  phone: ReturnType<typeof usePhoneControl>;
  notice: ReturnType<typeof taskNotice>;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const expansion = useComposerExpansion();
  const dockLift = expansion?.meta.dockLift;
  const { bottom } = useSafeAreaInsets();
  const { isRunning, run } = useAsyncAction();
  const { state, setPipState } = phone;
  const { pendingConfirmation, pipState, status } = state;
  const waiting = status === 'waiting_user';

  const collapse = useCallback(() => setPipState('collapsed'), [setPipState]);
  const pipVisible = isFocused && !expansion?.state.isPresented && !pendingConfirmation;
  const expanded = pipVisible && !notice && pipState === 'expanded';
  useFocusedBackPress(collapse, expanded);

  const anchorStyle = useAnimatedStyle(() => ({
    bottom:
      Math.max(bottom, composerHeight?.get() ?? 0) +
      (composerHeight ? (dockLift?.get() ?? 0) : 0) +
      composerContentGap,
  }));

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
  const stepLabel =
    state.maxSteps == null
      ? String(state.stepCount)
      : t('phoneControl.overlay.stepProgress', '{{step}}/{{max}}', {
          step: state.stepCount,
          max: state.maxSteps,
        });
  const collapseLabel = t('phoneControl.overlay.collapse', 'Collapse');

  if (!pipVisible) return null;
  if (notice) {
    if (pipState === 'closed') return null;
    return (
      <Animated.View
        className="absolute inset-x-4 z-20 flex-row items-center gap-2 rounded-2xl border border-border bg-card p-3"
        style={anchorStyle}
      >
        <Text accessibilityLiveRegion="polite" className="flex-1 text-sm text-foreground">
          {t(notice)}
        </Text>
        <Button
          accessibilityLabel={t('common.close')}
          icon={<XIcon />}
          onPress={() => setPipState('closed')}
          size="sm"
          variant="ghost"
        />
      </Animated.View>
    );
  }

  const canTakeOver = status === 'running' && !!state.targetPackageName;
  const preview = (
    <ScreenPreview
      expanded={expanded}
      screenshot={state.latestScreenshotBase64}
      onTakeOver={canTakeOver ? () => void runTaskAction() : undefined}
      disabled={isRunning}
    />
  );

  return (
    <View className="absolute inset-0 z-20" pointerEvents="box-none">
      {expanded ? (
        <Pressable accessible={false} className="absolute inset-0 bg-scrim/40" onPress={collapse} />
      ) : null}
      <Animated.View
        className={
          expanded
            ? 'absolute inset-x-4 top-3 items-center justify-end'
            : 'absolute inset-x-4 top-3 items-end justify-end'
        }
        pointerEvents="box-none"
        style={anchorStyle}
      >
        {expanded ? (
          <View
            accessibilityViewIsModal
            className="max-h-full w-[220px] max-w-full shrink overflow-hidden rounded-2xl border-[0.5px] border-border bg-card shadow-sm"
            onAccessibilityEscape={collapse}
            testID="phone-control-pip-expanded"
          >
            <View className="flex-row items-center justify-between gap-1 px-3">
              <Text
                className="min-w-0 flex-1 font-semibold text-sm text-foreground"
                numberOfLines={2}
              >
                {appLabel}
              </Text>
              <Button
                accessibilityLabel={t('phoneControl.overlay.hide', 'Hide screen')}
                hitSlop={6}
                icon={<XIcon />}
                onPress={() => setPipState('closed')}
                size="sm"
                variant="ghost"
              />
            </View>
            <ScrollView className="min-h-0 grow-0 shrink" contentContainerClassName="gap-2 pb-2">
              {preview}
              <View className="gap-2 px-3">
                <View className="flex-row flex-wrap items-center justify-between gap-1">
                  <Text
                    className={
                      waiting
                        ? 'text-sm font-medium text-warning'
                        : 'text-sm font-medium text-foreground'
                    }
                  >
                    {waiting
                      ? t('phoneControl.overlay.needsYou', 'Needs you')
                      : status === 'paused'
                        ? t('phoneControl.overlay.paused', 'Paused')
                        : t('phoneControl.overlay.progress', 'In progress')}
                  </Text>
                  <StepPill label={stepLabel} />
                </View>
                {message || state.currentActionLabel ? (
                  <Text className="text-sm text-foreground">
                    {message ? t(message) : state.currentActionLabel}
                  </Text>
                ) : null}
                {state.recentSteps.length > 0 ? <RecentSteps steps={state.recentSteps} /> : null}
              </View>
            </ScrollView>
            <View className="flex-row flex-wrap justify-center gap-1.5 border-t-[0.5px] border-border px-2 py-2">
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
                <Button.Label>{collapseLabel}</Button.Label>
              </Button>
              <Button
                disabled={isRunning || status === 'confirming'}
                onPress={() => void runTaskAction()}
                variant={canUseMainScreen ? 'secondary' : 'default'}
                size="xs"
              >
                <Button.Label>{taskActionLabel}</Button.Label>
              </Button>
              <Button
                disabled={isRunning}
                onPress={() => void stop()}
                size="xs"
                variant="secondary"
              >
                <Button.Label>{t('phoneControl.overlay.stop', 'Stop')}</Button.Label>
              </Button>
            </View>
          </View>
        ) : pipState === 'closed' ? (
          <ClosedPip onPress={collapse} waiting={waiting} />
        ) : (
          <View className="w-24 overflow-hidden rounded-xl border-[0.5px] border-border bg-card shadow-sm">
            <View className="flex-row items-center gap-0.5 pl-2">
              <Text
                className="min-w-0 flex-1 font-medium text-xs text-foreground"
                numberOfLines={1}
              >
                {appLabel}
              </Text>
              <Button
                accessibilityLabel={t('phoneControl.overlay.hide', 'Hide screen')}
                hitSlop={4}
                icon={<XIcon />}
                onPress={() => setPipState('closed')}
                size="xs"
                variant="ghost"
              />
            </View>
            {canTakeOver ? preview : null}
            <Pressable
              accessibilityLabel={t('phoneControl.overlay.expand', 'Expand {{app}} screen', {
                app: appLabel,
              })}
              accessibilityRole="button"
              className="active:opacity-80"
              onPress={() => setPipState('expanded')}
              testID="phone-control-pip-collapsed"
            >
              {!canTakeOver ? preview : null}
              <View className="min-h-12 flex-row items-center justify-center gap-1 px-1 py-1">
                <MonitorIcon className="size-4 text-muted-foreground" />
                <StepPill label={stepLabel} />
              </View>
            </Pressable>
          </View>
        )}
      </Animated.View>
    </View>
  );
}

function ClosedPip({ onPress, waiting }: { onPress: () => void; waiting: boolean }) {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      className={`min-h-12 flex-row items-center gap-2 rounded-full border-[0.5px] bg-card px-3 py-2 shadow-sm active:bg-secondary ${waiting ? 'border-warning' : 'border-border'}`}
      onPress={onPress}
      testID="phone-control-pip-closed"
    >
      {waiting ? (
        <View className="size-1.5 rounded-full bg-warning" />
      ) : (
        <MonitorIcon className="size-4 text-muted-foreground" />
      )}
      <Text
        className={
          waiting ? 'font-medium text-sm text-warning' : 'font-medium text-sm text-foreground'
        }
      >
        {waiting
          ? t('phoneControl.overlay.needsYou', 'Needs you')
          : t('phoneControl.overlay.show', 'Show screen')}
      </Text>
    </Pressable>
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
    <View className="gap-1">
      <Text className="font-medium text-xs text-muted-foreground">
        {t('phoneControl.overlay.recentSteps', 'Recent steps')}
      </Text>
      {steps.slice(-3).map(({ action, detail, failed, stepIndex }) => {
        const [key, fallback] = STEP_ACTION_KEYS[action];
        return (
          <Text className="text-xs text-muted-foreground" key={stepIndex} numberOfLines={2}>
            {failed
              ? t('phoneControl.overlay.stepFailed', { action: t(key, fallback) })
              : action === 'launch_app'
                ? t(key, fallback)
                : detail || t(key, fallback)}
          </Text>
        );
      })}
    </View>
  );
}

function StepPill({ label }: { label: string }) {
  return (
    <View className="rounded-full bg-secondary px-2 py-0.5">
      <Text className="font-mono text-xs text-muted-foreground">{label}</Text>
    </View>
  );
}

function ScreenPreview({
  expanded,
  screenshot,
  onTakeOver,
  disabled,
}: {
  expanded: boolean;
  screenshot: string | null;
  onTakeOver?: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const label = t('phoneControl.overlay.noPreview', 'Screen preview unavailable');
  const content = (
    <View
      className={`${expanded ? 'h-52' : 'h-32'} items-center justify-center gap-1 bg-secondary`}
    >
      {screenshot ? (
        <Image
          accessible={expanded && !onTakeOver}
          accessibilityLabel={t('phoneControl.overlay.preview', 'Current phone screen')}
          cachePolicy="none"
          className="size-full"
          contentFit="contain"
          source={`data:image/jpeg;base64,${screenshot}`}
        />
      ) : (
        <>
          <MonitorIcon
            className={expanded ? 'size-7 text-muted-foreground' : 'size-5 text-muted-foreground'}
          />
          {expanded ? (
            <Text className="px-2 text-center text-xs text-muted-foreground">{label}</Text>
          ) : null}
        </>
      )}
    </View>
  );
  if (!onTakeOver) return content;
  const hint = t('phoneControl.overlay.tapToTakeOver');
  return (
    <Pressable
      accessibilityLabel={hint}
      accessibilityRole="button"
      className="active:opacity-80"
      disabled={disabled}
      onPress={onTakeOver}
      testID="phone-control-preview-takeover"
    >
      {content}
      <Text className="px-1 pt-1 text-center text-xs font-medium text-primary">{hint}</Text>
    </Pressable>
  );
}
