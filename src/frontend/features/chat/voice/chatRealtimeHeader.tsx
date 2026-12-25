import AudioLinesIcon from '@cherrystudio/app-icons/icons/audio-lines';
import { type HeaderToolbarAction, useToast } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { usePreference } from '@/frontend/data/hooks';
import { useModels, useProviders } from '@/frontend/hooks/chat';
import { useChatRealtimeHeaderStore } from '@/frontend/hooks/useChatRealtimeHeader';
import { voiceErrorLabelKey } from '@/frontend/utils/voiceErrorLabel';
import type { RealtimeVoiceCall } from '@/shared/contracts/voice';
import { getRealtimeVoiceVendor, supportsCloudVoiceModel } from '@/shared/utils/voiceModelSupport';

import { useRealtimeCall } from './useRealtimeCall';

function isCallOpen(call: RealtimeVoiceCall | null) {
  return Boolean(call && call.phase !== 'closed');
}

export function useChatRealtimeHeaderAction(disabled?: boolean): HeaderToolbarAction | undefined {
  const { t } = useTranslation();
  const { toast } = useToast();
  const store = useChatRealtimeHeaderStore();
  const [id] = usePreference('feature.voice.realtime_model_id');
  const { models } = useModels({}, { enabled: Boolean(id) });
  const { providers } = useProviders({}, { enabled: Boolean(id) });
  const { realtime } = useBackendModule('voice');
  const callOpen = useRealtimeCall(realtime, isCallOpen);
  const pending = useRef(false);
  const [starting, setStarting] = useState(false);

  const model = models.find((item) => item.id === id);
  const provider = model && providers.find((item) => item.id === model.providerId);
  const eligible = Boolean(
    model?.isEnabled &&
    !model.isHidden &&
    provider?.isEnabled &&
    supportsCloudVoiceModel(getRealtimeVoiceVendor(provider), model, 'realtime'),
  );

  const start = useCallback(async () => {
    Keyboard.dismiss();
    if (pending.current || isCallOpen(realtime.getCall())) return;
    pending.current = true;
    setStarting(true);
    try {
      const sessionId = await store.ensureSession();
      if (sessionId) await realtime.start(sessionId);
    } catch (error) {
      toast.show({ label: t(voiceErrorLabelKey(error)), variant: 'danger' });
    } finally {
      pending.current = false;
      setStarting(false);
    }
  }, [realtime, store, t, toast]);

  return useMemo(() => {
    if (!eligible) return undefined;
    return {
      key: 'realtime-voice',
      type: 'icon',
      icon: AudioLinesIcon,
      nativeIcon: require('@/assets/header-toolbar/audio-lines.png'),
      accessibilityLabel: t('voice.realtime.start'),
      disabled: Boolean(disabled || starting || callOpen),
      testID: 'chat-header-realtime',
      onPress: () => void start(),
    };
  }, [callOpen, disabled, eligible, start, starting, t]);
}
