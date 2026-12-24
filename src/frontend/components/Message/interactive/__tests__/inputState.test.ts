import { CacheService, createInMemoryKvStorage } from '@/frontend/data/CacheService';
import { cardExamples } from '@/shared/data/types/generativeUI';
import { readProgram } from '@/shared/utils/interactive/program';

import { inputState, observeCardInputs, cachedCard } from '../inputState';

const { fields } = readProgram(cardExamples.budget)!;

test('edits survive remounts in memory only and reset to message defaults', () => {
  const storage = createInMemoryKvStorage();
  const cache = new CacheService(storage);
  const open = () => inputState('one', cardExamples.budget, fields, { cache });
  open().save({ $days: 8, extra: 'unknown', total: 720 });
  expect(open().initialState).toEqual({ $days: 8 });
  expect(storage.getAllKeys()).toEqual([]);
  expect(
    inputState('one', cardExamples.budget, fields, { cache: new CacheService(storage) })
      .initialState,
  ).toEqual({});
  open().save({ $days: 3 });
  expect(open().initialState).toEqual({});
  open().save({ $days: 500 });
  expect(open().initialState).toEqual({});
});

test('the memory cache evicts stale edits and isolates identical programs', () => {
  const cache = new CacheService(createInMemoryKvStorage());
  const open = (i: number) => inputState(String(i), cardExamples.budget, fields, { cache });
  for (let i = 0; i < 65; i++) open(i).save({ $days: 6 });
  expect(open(0).initialState).toEqual({});
  expect(open(64).initialState).toEqual({ $days: 6 });
});

test('cache initialization prunes the obsolete persistent entry without restoring it', () => {
  const storage = createInMemoryKvStorage();
  storage.set('chat.interactive_inputs', JSON.stringify({ previous: { $days: 6 } }));
  storage.set('chat.last_agent_id', JSON.stringify('keep'));
  const cache = new CacheService(storage);
  expect(storage.getAllKeys()).toEqual(['chat.last_agent_id']);
  expect(cache.getPersist('chat.last_agent_id')).toBe('keep');
});

test('merged revisions and local navigation remain in memory, isolated by patch', () => {
  const storage = createInMemoryKvStorage();
  const cache = new CacheService(storage);
  const card = { scope: 'previous', source: '$days = 4' };
  const revision = { patch: card.source, inherited: { $days: 5 } };
  const open = () =>
    inputState(card.scope, cardExamples.budget, fields, {
      cache,
      revision,
      defaults: { $page: 0 },
    });
  open().rememberRevision?.();
  expect(open().initialState).toEqual({ $days: 5 });
  open().save({ $days: 8, $page: 1, secret: 'unrecognized' });
  expect(cachedCard(card, cache)).toMatchObject({
    content: cardExamples.budget,
    state: { $days: 8, $page: 1 },
  });
  expect(open().initialState).toEqual({ $days: 8, $page: 1 });
  expect(inputState(card.scope, cardExamples.budget, fields, { cache }).initialState).toEqual({});
  expect(storage.getAllKeys()).toEqual([]);
});

test('a text field stays separate from the card source and never writes a draft to disk', () => {
  const storage = createInMemoryKvStorage();
  const cache = new CacheService(storage);
  const card = {
    scope: 'notes',
    source: 'root = Card("Note", [TextField("Note", $note)])\n$note = ""',
  };
  const draft = 'Example ]]>openui:content?name=notes';
  const { fields } = readProgram(card.source)!;
  inputState(card.scope, card.source, fields, { cache }).save({ $note: draft });
  expect(cachedCard(card, cache)).toMatchObject({ state: { $note: draft } });
  expect(storage.getAllKeys()).toEqual([]);
});

test('folded summaries observe only their cards, including reset and unsubscribe', () => {
  const source = cardExamples.budget;
  const first = inputState('first', source, fields);
  const second = inputState('second', source, fields);
  const observer = observeCardInputs([{ scope: 'first', source }], () => ({}));
  const notify = jest.fn();
  const stop = observer.subscribe(notify);
  const original = observer.getSnapshot();
  second.save({ $days: 7 });
  expect(notify).not.toHaveBeenCalled();
  expect(observer.getSnapshot()).toBe(original);
  first.save({ $days: 8 });
  expect(observer.getSnapshot()).not.toBe(original);
  first.save({ $days: 3 });
  expect(notify).toHaveBeenCalledTimes(2);
  stop();
  first.save({ $days: 8 });
  expect(notify).toHaveBeenCalledTimes(2);
});
