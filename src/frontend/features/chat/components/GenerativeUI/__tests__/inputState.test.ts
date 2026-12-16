import { CacheService, createInMemoryKvStorage } from '@/frontend/data/CacheService';
import { generativeUIExample } from '@/shared/data/types/generativeUI';

import { inputState, savedCard } from '../inputState';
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

test('migrates legacy values to an SDK message and restores local navigation state', () => {
  const cache = new CacheService(createInMemoryKvStorage());
  const { fields } = readProgram(generativeUIExample)!;
  const card = { scope: 'previous', source: generativeUIExample };
  const open = () => inputState(card.scope, card.source, fields, cache, undefined, { $page: 0 });
  const key = 'chat.interactive_inputs';
  open().save({ $days: 5 });
  const [id] = Object.keys(cache.getPersist(key)!);
  cache.setPersist(key, { [id]: { $days: 6 } });
  expect(open().initialState).toEqual({ $days: 6 });
  open().save({ $days: 8, $page: 1, secret: 'unrecognized' });
  expect(typeof cache.getPersist(key)![id]).toBe('string');
  expect(savedCard(card, cache)).toEqual({
    content: card.source,
    state: { $days: 8, $page: 1 },
    saved: true,
  });
  expect(open().initialState).toEqual({ $days: 8, $page: 1 });
});

test('a reserved message marker in a text field cannot replace the persisted card', () => {
  const cache = new CacheService(createInMemoryKvStorage());
  const card = {
    scope: 'notes',
    source: 'root = Card("Note", [TextField("Note", $note)])\n$note = ""',
  };
  const { fields } = readProgram(card.source)!;
  inputState(card.scope, card.source, fields, cache).save({
    $note: 'Example ]]>openui:content?name=notes',
  });
  expect(savedCard(card, cache)).toMatchObject({
    content: card.source,
    state: { $note: 'Example ]]>openui:content?name=notes' },
  });
});
