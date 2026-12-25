import { useCallback, useSyncExternalStore } from 'react';

import type { RealtimeVoiceCall, RealtimeVoiceModule } from '@/shared/contracts/voice';

export function useRealtimeCall<T>(
  realtime: RealtimeVoiceModule,
  select: (call: RealtimeVoiceCall | null) => T,
) {
  const getSnapshot = useCallback(() => select(realtime.getCall()), [realtime, select]);
  return useSyncExternalStore(realtime.subscribe, getSnapshot, getSnapshot);
}
