import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PreferenceKeyType, PreferenceSchema } from '@/shared/data/preference';
import type { UniqueModelId } from '@/shared/data/types/model';

import { useProtectedProviderModelIds } from '../useProtectedProviderModelIds';

jest.mock('@/frontend/components/ModelPicker', () => ({
  useModelSettingSelections: () => ({ selections: { chat: 'openai::gpt-4o' } }),
}));

const mockPreferences: Partial<PreferenceSchema> = {
  'feature.voice.dictation_engine': 'openai::whisper-1',
  'feature.voice.speech_engine': 'openai::tts-1',
  'feature.voice.realtime_model_id': 'openai::gpt-realtime',
};
jest.mock('@/frontend/data/hooks', () => ({
  useMultiplePreferences: (mapping: Record<string, PreferenceKeyType>) => [
    Object.fromEntries(Object.entries(mapping).map(([name, key]) => [name, mockPreferences[key]])),
  ],
}));

test('protects selected cloud voice models alongside other model defaults', () => {
  let protectedIds: ReadonlySet<UniqueModelId> | undefined;
  function Probe() {
    protectedIds = useProtectedProviderModelIds();
    return null;
  }

  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe />);
  });
  expect(protectedIds).toEqual(
    new Set(['openai::gpt-4o', 'openai::whisper-1', 'openai::tts-1', 'openai::gpt-realtime']),
  );

  mockPreferences['feature.voice.speech_engine'] = 'system';
  act(() => renderer.update(<Probe />));
  expect(protectedIds).toEqual(
    new Set(['openai::gpt-4o', 'openai::whisper-1', 'openai::gpt-realtime']),
  );
  act(() => renderer.unmount());
});
