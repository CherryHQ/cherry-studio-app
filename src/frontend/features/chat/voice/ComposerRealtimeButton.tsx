import AudioLinesIcon from '@cherrystudio/app-icons/icons/audio-lines';
import { Composer, useToast } from '@cherrystudio/ui/components';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { usePreference } from '@/frontend/data/hooks';
import { useModels, useProviders } from '@/frontend/hooks/chat';
import { voiceErrorLabelKey } from '@/frontend/utils/voiceErrorLabel';
import type { RealtimeVoiceCall } from '@/shared/contracts/voice';
import { getRealtimeVoiceVendor, supportsCloudVoiceModel } from '@/shared/utils/voiceModelSupport';

import { useRealtimeCall } from './useRealtimeCall';

function isCallOpen(call: RealtimeVoiceCall | null) {
  return Boolean(call && call.phase !== 'closed');
}

export function ComposerRealtimeButton({
  disabled,
  ensureSession,
}: {
  disabled?: boolean;
  ensureSession(): Promise<string | undefined>;
}) {
  const [id] = usePreference('feature.voice.realtime_model_id');
  const { models } = useModels({}, { enabled: Boolean(id) });
  const { providers } = useProviders({}, { enabled: Boolean(id) });
  const model = models.find((item) => item.id === id);
  const provider = model && providers.find((item) => item.id === model.providerId);
  if (
    !model?.isEnabled ||
    model.isHidden ||
    !provider?.isEnabled ||
    !supportsCloudVoiceModel(getRealtimeVoiceVendor(provider), model, 'realtime')
  )
    return null;
  return <RealtimeStartAction disabled={disabled} ensureSession={ensureSession} />;
}

function RealtimeStartAction({
  disabled,
  ensureSession,
}: {
  disabled?: boolean;
  ensureSession(): Promise<string | undefined>;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { realtime } = useBackendModule('voice');
  const callOpen = useRealtimeCall(realtime, isCallOpen);
  const pending = useRef(false);
  const [starting, setStarting] = useState(false);
  const start = async () => {
    if (pending.current || isCallOpen(realtime.getCall())) return;
    pending.current = true;
    setStarting(true);
    try {
      const sessionId = await ensureSession();
      if (sessionId) await realtime.start(sessionId);
    } catch (error) {
      toast.show({ label: t(voiceErrorLabelKey(error)), variant: 'danger' });
    } finally {
      pending.current = false;
      setStarting(false);
    }
  };

  return (
    <Composer.Action
      accessibilityLabel={t('voice.realtime.start')}
      className="bg-transparent"
      disabled={disabled || starting || callOpen}
      onPress={() => void start()}
      testID="chat-composer-realtime"
    >
      <AudioLinesIcon className="size-5 text-foreground" />
    </Composer.Action>
  );
}
