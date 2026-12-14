import { CacheService, createInMemoryKvStorage } from '@/frontend/data/CacheService';
import { generativeUIExample } from '@/shared/data/types/generativeUI';

import { inputState } from '../inputState';
import { readProgram } from '../program';

test('a cold cache reload keeps edits, drops unknown keys, and resets to message defaults', () => {
  const storage = createInMemoryKvStorage();
  const { fields } = readProgram(generativeUIExample)!;
  const restore = () => inputState('one', generativeUIExample, fields, new CacheService(storage));
  restore().save({ $days: 8, extra: 'unknown', total: 720 });
  expect(restore().initialState).toEqual({ $days: 8 });
  restore().save({ $days: 3 });
  expect(restore().initialState).toEqual({});
  restore().save({ $days: 500 });
  expect(restore().initialState).toEqual({});
});

test('the profile cache evicts stale edits and isolates identical programs', () => {
  const cache = new CacheService(createInMemoryKvStorage());
  const { fields } = readProgram(generativeUIExample)!;
  const open = (i: number) => inputState(String(i), generativeUIExample, fields, cache);
  for (let i = 0; i < 65; i++) open(i).save({ $days: 6 });
  expect(open(0).initialState).toEqual({});
  expect(open(64).initialState).toEqual({ $days: 6 });
});
