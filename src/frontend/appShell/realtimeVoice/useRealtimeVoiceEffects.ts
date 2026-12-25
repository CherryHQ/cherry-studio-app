import { useRecordingLevel } from '@cherrystudio/ui/components';
import { useEffect, useEffectEvent, useRef, useState } from 'react';

import type { RealtimeVoiceCall, RealtimeVoiceModule } from '@/shared/contracts/voice';

/** Feeds native duplex microphone & playback RMS levels into a CherryUI SharedValue. */
export function useRealtimeAudioLevel(realtime: RealtimeVoiceModule) {
  const { level, updateLevel } = useRecordingLevel();

  useEffect(() => {
    const sync = ({ input, output }: { input: number; output: number }) => {
      updateLevel(Math.max(input, output));
    };
    sync(realtime.getLevels());
    return realtime.subscribeLevels(sync);
  }, [realtime, updateLevel]);

  return level;
}

/** Tracks connected call duration (`MM:SS`) strictly after `startedAt` is set. */
export function useRealtimeDurationLabel(
  startedAt: number | null,
  running: boolean,
): string | undefined {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (startedAt === null || !running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, startedAt]);

  if (startedAt === null) return undefined;
  const totalSeconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** Surfaces transcript persistence failures once per call and auto-minimizes for user approvals. */
export function useRealtimeCallEffects({
  call,
  onPersistFailed,
  onNeedsUserAction,
}: {
  call: RealtimeVoiceCall | null;
  onPersistFailed: () => void;
  onNeedsUserAction: () => void;
}) {
  const reportedPersistId = useRef<string | undefined>(undefined);
  const autoMinimizedTurnKey = useRef<string | undefined>(undefined);
  const reportPersistFailed = useEffectEvent(onPersistFailed);
  const handleNeedsUserAction = useEffectEvent(onNeedsUserAction);

  useEffect(() => {
    if (!call?.persistFailed || reportedPersistId.current === call.id) return;
    reportedPersistId.current = call.id;
    reportPersistFailed();
  }, [call?.id, call?.persistFailed]);

  useEffect(() => {
    if (!call || call.phase === 'closed' || call.minimized) return;
    const status = call.work?.status;
    if (status !== 'awaiting-approval' && status !== 'awaiting-input') return;
    const key = `${call.id}:${call.work?.turnId}:${status}`;
    if (autoMinimizedTurnKey.current === key) return;
    autoMinimizedTurnKey.current = key;
    handleNeedsUserAction();
  }, [call]);
}
