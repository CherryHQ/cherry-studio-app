import { CacheService, createInMemoryKvStorage } from '@/frontend/data/CacheService';
import {
  captureCardRevision,
  removeCardDrafts,
  type CardIdentity,
} from '@/frontend/data/cardDrafts';
import type { CardTextSnapshots } from '@/shared/contracts/storage';
import type { SavedCardRevision } from '@/shared/data/types/cardRevision';
import { cardExamples } from '@/shared/data/types/generativeUI';
import { mergeCard, readValidatedStatic, revisionForBlock } from '@/shared/utils/interactive';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { inputState } from '../inputState';

const snapshots: jest.Mocked<CardTextSnapshots> = {
  readCardTextSnapshot: jest.fn(),
  saveCardTextSnapshot: jest.fn(),
  removeCardTextSnapshot: jest.fn(),
};

beforeEach(() => {
  snapshots.readCardTextSnapshot.mockReset().mockReturnValue(null);
  snapshots.saveCardTextSnapshot.mockReset().mockReturnValue('saved');
  snapshots.removeCardTextSnapshot.mockReset().mockResolvedValue(true);
});

const original: CardIdentity = {
  sessionId: 'trip',
  messageId: 'one',
  partId: 'answer',
  blockKey: 'block:openui-lang:0',
};
const target = (content: string) => ({
  partId: original.partId,
  blockKey: original.blockKey,
  digest: sha256HexOfText(content),
});
function edit(messageId: string, source: string, patch: string): SavedCardRevision {
  return {
    version: 1,
    patch: target(patch),
    base: { ...target(source), messageId },
    ...mergeCard(source, patch)!,
  };
}

function open(cache: CacheService, source: string, identity = original, slot = 'slot') {
  const definition = readValidatedStatic(source)!;
  return inputState(slot, source, definition.program.fields, {
    cache,
    identity,
    snapshots,
    defaults: definition.result.stateDeclarations,
  });
}

test('two offscreen edits capture compatible inputs once, reset only the selected version', async () => {
  const storage = createInMemoryKvStorage();
  const cache = new CacheService(storage);
  const source = cardExamples.budget;
  const first = open(cache, source);
  first.save({ $days: 5 });
  first.flush();
  const second = edit('one', source, 'cost = 100 * $days');
  captureCardRevision('trip', 'two', second, snapshots, cache);
  const third = edit('two', second.content, 'cost = (100 + 40) * $days');
  captureCardRevision('trip', 'three', third, snapshots, cache);
  first.save({ $days: 9 });
  first.flush();
  const cold = new CacheService(storage);
  const current = { ...original, messageId: 'three', revision: third };
  const inputs = open(cold, third.content, current, 'other-slot');
  expect(inputs.initialState).toEqual({ $days: 5 });
  expect(third.content).toContain('100 + 40');
  expect(revisionForBlock(third, target('cost = 1000'))).toBeUndefined();
  inputs.change('reset');
  const reopened = new CacheService(storage);
  expect(open(reopened, third.content, current).initialState).toEqual({});
  expect(
    open(reopened, second.content, { ...original, messageId: 'two', revision: second })
      .initialState,
  ).toEqual({ $days: 5 });
  expect(open(reopened, source).initialState).toEqual({ $days: 9 });
  await removeCardDrafts(snapshots, { sessionId: 'trip', messageIds: ['one'], cache: reopened });
  expect(open(new CacheService(storage), source).initialState).toEqual({});
});

test('text, step and inspection state never enter the structured store', () => {
  const storage = createInMemoryKvStorage();
  const cache = new CacheService(storage);
  const source = `root = Card("",[notes,days,step])
$note = ""
$days = 1
$step = 1
notes = TextField("Notes",$note,{},true)
days = Stepper("Days",$days,1,7)
step = Metric("Step",$step)`;
  const draft = open(cache, source);
  draft.save({ $note: 'private', $days: 5, $step: 2 });
  expect(storage.getString('chat.card_drafts_v1')).not.toContain('private');
  expect(open(new CacheService(storage), source).initialState).toEqual({ $days: 5 });
  expect(
    open(new CacheService(storage), source, { ...original, partId: 'other' }).initialState,
  ).toEqual({});
  expect(open(new CacheService(storage), source.replace('Days', 'Guests')).initialState).toEqual(
    {},
  );
  draft.change('memory');
  draft.save({ $days: 6, $note: 'unsent' });
  expect(open(new CacheService(storage), source).initialState).toEqual({});
});

test('stable option identities follow reordered labels, an old unkeyed index cannot', () => {
  const source =
    'root = Card("",[route])\n$route = 0\nroute = Select("Route",$route,["Bus","Train","Air"],["b","t","a"])';
  const patch = 'route = Select("Route",$route,["Air","Bus","Train"],["a","b","t"])';
  const cache = new CacheService(createInMemoryKvStorage());
  open(cache, source).save({ $route: 1 });
  const revision = edit('one', source, patch);
  expect(
    open(cache, revision.content, { ...original, messageId: 'two', revision }).initialState,
  ).toEqual({ $route: 2 });
  const legacy = source.replace(',["b","t","a"]', '');
  expect(mergeCard(legacy, patch.replace(',["a","b","t"]', ''))?.inherit).toEqual([]);
  expect(mergeCard(source, '$route = 2')?.inherit).toEqual([]);
  expect(mergeCard(source, 'route = Bad("Injected")')).toBeUndefined();
});

test('date ranges are ordered calendar days and row identities and amounts are validated', () => {
  const source = `root = Card("",[dates,budget])
$range = ""
$rows = [{id:1,amount:90}]
dates = DateRange("Trip",$range)
budget = BudgetRows("USD",$rows)`;
  const cache = new CacheService(createInMemoryKvStorage());
  const draft = open(cache, source);
  const valid = {
    $range: '2028-02-29/2028-03-01',
    $rows: [
      { id: 2, amount: 5 },
      { id: 1, amount: 90 },
    ],
  };
  draft.save(valid);
  expect(open(cache, source).initialState).toEqual(valid);
  draft.save({
    $range: '2027-02-29/2027-03-01',
    $rows: [
      { id: 2, amount: 1 },
      { id: 2, amount: 2 },
    ],
  });
  expect(open(cache, source).initialState).toEqual({});
  draft.save({ $range: '2028-03-01/2028-02-29', $rows: [{ id: 1, amount: -1 }] });
  expect(open(cache, source).initialState).toEqual({});
});

test('deleting a session cancels its pending slider write', async () => {
  const storage = createInMemoryKvStorage();
  const cache = new CacheService(storage);
  const draft = open(cache, cardExamples.budget);
  draft.save({ $days: 6 });
  await removeCardDrafts(snapshots, { sessionId: 'trip', cache });
  draft.flush();
  expect(open(cache, cardExamples.budget).initialState).toEqual({});
  expect(storage.getString('chat.card_drafts_v1')).toBeUndefined();
});

test('a text snapshot requires an explicit action and leaves only a reference in cache', () => {
  const storage = createInMemoryKvStorage();
  const cache = new CacheService(storage);
  const source = 'root = Card("Notes",[TextField("Note",$note)])\n$note = ""';
  const draft = open(cache, source);
  draft.save({ $note: 'private note' });
  expect(snapshots.saveCardTextSnapshot).not.toHaveBeenCalled();
  expect(draft.change('text')).toBe(true);
  const [id, text] = snapshots.saveCardTextSnapshot.mock.calls[0];
  expect(text).toEqual({ $note: 'private note' });
  expect(storage.getString('chat.card_drafts_v1')).not.toContain('private note');
  snapshots.readCardTextSnapshot.mockReturnValueOnce(text);
  const restored = open(new CacheService(storage), source);
  expect(snapshots.readCardTextSnapshot).toHaveBeenCalledWith(id, 'saved');
  expect(restored.initialState).toEqual({ $note: 'private note' });
  restored.change('reset');
  expect(snapshots.removeCardTextSnapshot).toHaveBeenCalledWith(id, 'saved');
  expect(storage.getString('chat.card_drafts_v1')).toBeUndefined();
});

test('a failed replacement leaves the previous snapshot available until cleanup', async () => {
  const storage = createInMemoryKvStorage();
  const cache = new CacheService(storage);
  const source = 'root = Card("Notes",[TextField("Note",$note)])\n$note = ""';
  const draft = open(cache, source);
  draft.save({ $note: 'first' });
  expect(draft.change('text')).toBe(true);
  draft.save({ $note: 'replacement' });
  snapshots.saveCardTextSnapshot.mockReturnValueOnce(null);
  expect(draft.change('text')).toBe(false);
  expect(snapshots.removeCardTextSnapshot).not.toHaveBeenCalled();
  snapshots.saveCardTextSnapshot.mockReturnValueOnce('new-ref');
  jest.spyOn(storage, 'set').mockImplementationOnce(() => {
    throw new Error('storage full');
  });
  expect(draft.change('text')).toBe(false);
  expect(snapshots.removeCardTextSnapshot).toHaveBeenCalledWith(expect.any(String), 'new-ref');
  snapshots.readCardTextSnapshot.mockReturnValueOnce({ $note: 'first' });
  expect(open(new CacheService(storage), source).initialState).toEqual({ $note: 'first' });
  expect(snapshots.readCardTextSnapshot).toHaveBeenCalledWith(expect.any(String), 'saved');
  snapshots.removeCardTextSnapshot.mockResolvedValueOnce(false);
  expect(await removeCardDrafts(snapshots, { cache })).toBe(false);
  expect(storage.getString('chat.card_drafts_v1')).toBeUndefined();
});
