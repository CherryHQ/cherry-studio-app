import { useMemo } from 'react';

import { useModelSettingSelections } from '@/frontend/components/ModelPicker';
import { useMultiplePreferences } from '@/frontend/data/hooks';
import { isUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';

const VOICE_MODEL_PREFERENCES = {
  dictation: 'feature.voice.dictation_engine',
  speech: 'feature.voice.speech_engine',
  realtime: 'feature.voice.realtime_model_id',
} as const;

export function useProtectedProviderModelIds(): ReadonlySet<UniqueModelId> {
  const { selections } = useModelSettingSelections();
  const [voiceSelections] = useMultiplePreferences(VOICE_MODEL_PREFERENCES);
  return useMemo(
    () =>
      new Set(
        [...Object.values(selections), ...Object.values(voiceSelections)].filter(isUniqueModelId),
      ),
    [selections, voiceSelections],
  );
}
