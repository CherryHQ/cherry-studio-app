import { useToast } from '@cherrystudio/ui/components';
import { useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import type { RealtimeVoiceCall, RealtimeVoiceModule } from '@/shared/contracts/voice';

import { useRealtimeCall } from './useRealtimeCall';

const reportedFailures = new WeakMap<RealtimeVoiceModule, string>();

function selectFailedCallId(call: RealtimeVoiceCall | null) {
  return call?.persistFailed ? call.id : undefined;
}

/** Lives above the composer slot so an approval overlay cannot suppress the save error. */
export function RealtimeVoiceFeedback() {
  const { realtime } = useBackendModule('voice');
  const { toast } = useToast();
  const { t } = useTranslation();
  const failedCall = useRealtimeCall(realtime, selectFailedCallId);
  useLayoutEffect(() => {
    if (!failedCall || reportedFailures.get(realtime) === failedCall) return;
    reportedFailures.set(realtime, failedCall);
    toast.show({ label: t('voice.realtime.persistFailed'), variant: 'danger' });
  }, [failedCall, realtime, t, toast]);
  return null;
}
