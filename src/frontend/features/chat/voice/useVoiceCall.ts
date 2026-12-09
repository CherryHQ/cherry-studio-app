import { type ToastController, useAlert, useToast } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useSharedValue } from 'react-native-reanimated';

import { useBackendModule } from '@/frontend/data';
import { useActiveElapsedTime } from '@/frontend/hooks/useElapsedTime';
import { voiceErrorLabelKey } from '@/frontend/utils/voiceErrorLabel';
import {
  VoiceError,
  type VoiceCallPhase,
  type VoiceCallRoute,
  type VoiceCallStartOptions,
} from '@/shared/contracts/voice';

export function isVoiceCallActive(phase: VoiceCallPhase): boolean {
  return (
    phase === 'listening' || phase === 'thinking' || phase === 'speaking' || phase === 'interrupted'
  );
}

export function useVoiceCall({
  onNeedsConfiguration,
  configurationToast,
}: {
  onNeedsConfiguration?: () => void;
  configurationToast?: ToastController;
} = {}) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const voice = useBackendModule('voice');
  const permissions = useBackendModule('permissions');
  const snapshot = useSyncExternalStore(voice.subscribeCall, voice.getCallSnapshot);
  const level = useSharedValue(0);
  const { elapsedMs, reset } = useActiveElapsedTime(isVoiceCallActive(snapshot.phase));
  const attempt = useRef<{ cancelled: boolean } | null>(null);

  useLayoutEffect(() => {
    level.set(snapshot.level);
  }, [level, snapshot.level]);

  const release = useCallback(async () => {
    if (attempt.current) attempt.current.cancelled = true;
    attempt.current = null;
    await voice.stopCall();
  }, [voice]);

  useLayoutEffect(
    () => () => {
      if (attempt.current) void release().catch(() => undefined);
    },
    [release],
  );

  const reportError = (error: unknown) => {
    toast.show({ label: t(voiceErrorLabelKey(error)), variant: 'danger' });
  };

  const start = async (options: VoiceCallStartOptions): Promise<boolean> => {
    if (attempt.current) {
      const phase = voice.getCallSnapshot().phase;
      if (phase === 'connecting' || isVoiceCallActive(phase)) return false;
    }
    reset();
    const owner = { cancelled: false };
    attempt.current = owner;
    try {
      await voice.startCall(options);
      return !owner.cancelled;
    } catch (error) {
      if (owner.cancelled) return false;
      attempt.current = null;
      if (error instanceof VoiceError && error.code === 'service-not-configured') {
        onNeedsConfiguration?.();
        (configurationToast ?? toast).show({
          label: t('voice.error.serviceNotConfigured'),
          variant: 'danger',
        });
      } else if (error instanceof VoiceError && error.code === 'permission-blocked') {
        alert.confirm({
          title: t('settings.permissions.accessRequired'),
          description: t('voice.error.permissionDenied'),
          confirmLabel: t('settings.permissions.openSystemSettings'),
          onConfirm: () =>
            permissions.openSystemSettings().catch(() => {
              toast.show({ label: t('settings.permissions.actionFailed'), variant: 'danger' });
            }),
        });
      } else {
        reportError(error);
      }
      return false;
    }
  };

  const stop = async (): Promise<void> => {
    haptics.light();
    try {
      await release();
    } catch (error) {
      reportError(error);
    }
  };

  const toggleMute = async (): Promise<void> => {
    haptics.light();
    try {
      await voice.setCallMuted(!snapshot.muted);
    } catch (error) {
      reportError(error);
    }
  };

  const setRoute = async (route: VoiceCallRoute): Promise<void> => {
    haptics.light();
    try {
      await voice.setCallRoute(route);
    } catch (error) {
      reportError(error);
    }
  };

  const interrupt = () => {
    haptics.light();
    voice.interruptCall();
  };

  const sendText = (text: string) => {
    const input = text.trim();
    if (input) voice.sendCallText(input);
  };

  return {
    snapshot,
    level,
    elapsedSeconds: Math.floor(elapsedMs / 1000),
    start,
    stop,
    toggleMute,
    setRoute,
    interrupt,
    sendText,
  };
}
