import { QueryClient } from '@tanstack/react-query';

import { queryKeys } from '../../queryKeys';
import { refreshVoiceQueries } from '../refreshVoiceQueries';

test('settings changes also expire chat dictation and audio status without touching models', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const voice = queryKeys.voice;
  const keys = [
    voice.effectiveEngine('dictation', null),
    voice.engineStatus('dictation', 'system'),
    voice.engineStatus('dictation', 'sensevoice'),
    voice.engineStatuses('speech', null, null),
    voice.transcriptionStatus('sensevoice', null, null),
    voice.voices('system', 'en'),
    voice.voices('system', 'zh'),
  ];
  for (const key of [...keys, queryKeys.models.list()]) client.setQueryData(key, []);
  expect(client.getQueryCache().getAll()).toHaveLength(keys.length + 1);
  await refreshVoiceQueries(client);
  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(queryKeys.models.list())?.isInvalidated).toBe(false);
});
