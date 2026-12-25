import { useQuery } from '@tanstack/react-query';

import { queryKeys, useBackendModule, usePreference } from '@/frontend/data';
import { VOICE_ENGINES } from '@/shared/contracts/voice';
import { isUniqueModelId } from '@/shared/data/types/model';

/** Keep the enabled entry actionable when the device needs setup, so it can offer guidance. */
export function useDictationAvailability(): boolean {
  const voice = useBackendModule('voice');
  const [engine] = usePreference('feature.voice.dictation_engine');
  const selected =
    engine && isUniqueModelId(engine) ? engine : VOICE_ENGINES.find((entry) => entry === engine);
  const status = useQuery({
    queryKey: queryKeys.voice.engineStatus('dictation', selected),
    enabled: !!selected,
    queryFn: ({ signal }) => voice.getEngineStatus('dictation', selected!, { signal }),
    staleTime: 0,
    retry: false,
  });
  return (
    !!selected &&
    (status.data === 'ready' ||
      status.data === 'needs-setup' ||
      status.data === 'needs-model' ||
      status.data === 'needs-service') &&
    !status.isError
  );
}
