import { useLayoutEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { cacheService } from '@/frontend/data/CacheService';

import {
  clearActiveRemoteDraft,
  readActiveRemoteDraft,
  readRemoteDraft,
  remoteDraftKey,
  useRemoteDraftModel,
  useRemoteDraftPersistence,
  writeActiveRemoteDraft,
} from '../useRemoteDraftPersistence';

const initialAppState = AppState.currentState;
const appStateListeners = new Set<(state: AppStateStatus) => void>();
let renderer: ReactTestRenderer | undefined;

type Options = Parameters<typeof useRemoteDraftPersistence>[2];

function Probe({ draftKey, text, options }: { draftKey: string; text: string; options?: Options }) {
  useRemoteDraftPersistence(draftKey, text, options);
  return null;
}

function render(draftKey: string, text: string, options?: Options) {
  const element = <Probe draftKey={draftKey} text={text} options={options} />;
  act(() => {
    if (renderer) renderer.update(element);
    else renderer = create(element);
  });
}

function background() {
  AppState.currentState = 'background';
  appStateListeners.forEach((listener) => listener('background'));
}

beforeEach(() => {
  jest.useFakeTimers();
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  AppState.currentState = initialAppState;
  appStateListeners.clear();
  cacheService.cleanup();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('saves the latest text once typing pauses instead of on every keystroke', () => {
  const setPersist = jest.spyOn(cacheService, 'setPersist');
  render('draft', 'h');
  render('draft', 'he');
  render('draft', 'hel');
  expect(setPersist).not.toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(500));
  expect(setPersist).toHaveBeenCalledTimes(1);
  expect(readRemoteDraft('draft')).toBe('hel');
});

test('saves pending text when the draft closes, changes key, or the app leaves the foreground', () => {
  render('first', 'one');
  render('second', 'two');
  expect(readRemoteDraft('first')).toBe('one');
  expect(readRemoteDraft('second')).toBe('');

  act(() => appStateListeners.forEach((listener) => listener('background')));
  expect(readRemoteDraft('second')).toBe('two');

  render('second', 'three');
  act(() => renderer?.unmount());
  renderer = undefined;
  expect(readRemoteDraft('second')).toBe('three');
});

test('persists edits and deletion immediately when the app is already in the background', () => {
  const onPersist = jest.fn();
  render('draft', 'first', { onPersist });
  act(background);
  render('draft', 'last edit', { onPersist });
  expect(readRemoteDraft('draft')).toBe('last edit');
  expect(onPersist).toHaveBeenLastCalledWith('draft', 'last edit');
  render('draft', '', { onPersist });
  expect(readRemoteDraft('draft')).toBe('');
  expect(onPersist).toHaveBeenLastCalledWith('draft', '');
});

test('background reads the synchronous buffer before the edit renders and cancels the stale timer', () => {
  const onPersist = jest.fn();
  let buffer = 'rendered';
  render('draft', buffer, { getLatestText: () => buffer, onPersist });
  buffer = 'last keystroke';
  act(background);
  expect(readRemoteDraft('draft')).toBe(buffer);
  act(() => jest.advanceTimersByTime(500));
  expect(onPersist.mock.calls).toEqual([['draft', buffer]]);
  expect(readRemoteDraft('draft')).toBe(buffer);
});

test('an unchanged mount cannot overwrite a newer save for the same key on cleanup', () => {
  cacheService.setPersist('remote_agent.drafts', { draft: 'initial' });
  const onPersist = jest.fn();
  render('draft', 'initial', { getLatestText: () => 'initial', onPersist });
  let newer!: ReactTestRenderer;
  act(() => {
    newer = create(<Probe draftKey="draft" text="newer" />);
  });
  act(() => newer.unmount());
  expect(readRemoteDraft('draft')).toBe('newer');
  act(background);
  expect(readRemoteDraft('draft')).toBe('newer');
  act(() => renderer?.unmount());
  renderer = undefined;
  expect(readRemoteDraft('draft')).toBe('newer');
  expect(onPersist).not.toHaveBeenCalled();
});

test('switching keys flushes only the departing text with its own callback', () => {
  let buffer = 'old text';
  const getLatestText = () => buffer;
  const first = jest.fn();
  const second = jest.fn();
  render('old', buffer, { getLatestText, onPersist: first });
  buffer = 'new text';
  render('new', buffer, { getLatestText, onPersist: second });
  expect(first.mock.calls).toEqual([['old', 'old text']]);
  expect(second).not.toHaveBeenCalled();
  expect(readRemoteDraft('new')).toBe('');
  act(() => jest.advanceTimersByTime(500));
  expect(second.mock.calls).toEqual([['new', 'new text']]);
  expect(readRemoteDraft('old')).toBe('old text');
  expect(readRemoteDraft('new')).toBe('new text');
});

test('active drafts require saved text and stay isolated by credentials and connection', () => {
  const source = { draftScope: 'binding', ref: { kind: 'desktop', connectionId: 'pc' } } as const;
  const rebound = { ...source, draftScope: 'other' };
  const other = { ...source, ref: { ...source.ref, connectionId: 'other' } };
  const entry = { draftId: 'd', agentId: 'a' };
  writeActiveRemoteDraft(source, entry);
  expect(readActiveRemoteDraft(source)).toBeUndefined();
  const key = remoteDraftKey(source, 'draft:d');
  cacheService.setPersist('remote_agent.drafts', {
    [key]: 'unsent',
    [remoteDraftKey(rebound, 'draft:d')]: 'other grant',
    [remoteDraftKey(other, 'draft:d')]: 'other desktop',
  });
  expect(readActiveRemoteDraft(source)).toEqual(entry);
  expect(readActiveRemoteDraft(rebound)).toBeUndefined();
  expect(readActiveRemoteDraft(other)).toBeUndefined();
  writeActiveRemoteDraft(rebound, { draftId: 'd', agentId: undefined });
  expect(cacheService.getPersist('remote_agent.active_drafts')).toStrictEqual({
    'binding:pc': entry,
    'other:pc': { draftId: 'd' },
  });
  clearActiveRemoteDraft(source, 'older');
  expect(readActiveRemoteDraft(source)).toEqual(entry);
  clearActiveRemoteDraft(source, 'd');
  expect(readActiveRemoteDraft(source)).toBeUndefined();
  expect(readActiveRemoteDraft(rebound)).toEqual({ draftId: 'd' });
  cacheService.setPersist('remote_agent.drafts', { [remoteDraftKey(rebound, 'draft:d')]: '' });
  expect(readActiveRemoteDraft(rebound)).toBeUndefined();
  clearActiveRemoteDraft(rebound);
  expect(cacheService.getPersist('remote_agent.active_drafts')).toEqual({});
});

test('backgrounding after clearing an already-saved active draft does not reactivate it', () => {
  const source = { draftScope: 'binding', ref: { kind: 'desktop', connectionId: 'pc' } } as const;
  const key = remoteDraftKey(source, 'draft:a');
  const onPersist = jest.fn(() => {
    writeActiveRemoteDraft(source, { draftId: 'a', agentId: 'agent-a' });
  });
  render(key, 'saved text', { getLatestText: () => 'saved text', onPersist });
  act(() => jest.advanceTimersByTime(500));
  expect(readActiveRemoteDraft(source)).toEqual({ draftId: 'a', agentId: 'agent-a' });
  onPersist.mockClear();

  clearActiveRemoteDraft(source, 'a');
  expect(readActiveRemoteDraft(source)).toBeUndefined();

  act(background);
  expect(onPersist).not.toHaveBeenCalled();
  expect(readActiveRemoteDraft(source)).toBeUndefined();
});

test('clearing a pending non-active draft saves its text without invoking onPersist or clobbering another active draft', () => {
  const source = { draftScope: 'binding', ref: { kind: 'desktop', connectionId: 'pc' } } as const;
  const keyA = remoteDraftKey(source, 'draft:a');
  const keyB = remoteDraftKey(source, 'draft:b');
  cacheService.setPersist('remote_agent.drafts', { [keyA]: 'draft a' });
  writeActiveRemoteDraft(source, { draftId: 'a', agentId: 'agent-a' });

  const onPersist = jest.fn();
  render(keyB, 'draft b pending', { getLatestText: () => 'draft b pending', onPersist });
  clearActiveRemoteDraft(source, 'b');

  expect(readRemoteDraft(keyB)).toBe('draft b pending');
  expect(onPersist).not.toHaveBeenCalled();
  expect(readActiveRemoteDraft(source)).toEqual({ draftId: 'a', agentId: 'agent-a' });

  act(() => renderer?.unmount());
  renderer = undefined;
  expect(onPersist).not.toHaveBeenCalled();
  expect(readActiveRemoteDraft(source)).toEqual({ draftId: 'a', agentId: 'agent-a' });
});

test('restores an explicit model only for the same draft and Agent, including text-only legacy drafts', () => {
  let selection!: ReturnType<typeof useRemoteDraftModel>;
  function Model({ draft, agent }: { draft: string; agent: string }) {
    const current = useRemoteDraftModel(draft, agent);
    useLayoutEffect(() => {
      selection = current;
    }, [current]);
    return null;
  }
  cacheService.setPersist('remote_agent.drafts', { first: 'unsent text' });
  act(() => {
    renderer = create(<Model draft="first" agent="a" />);
  });
  expect(selection.model).toBeUndefined();
  const model = {
    providerId: 'provider',
    modelId: 'm',
    name: 'My Model',
    providerName: 'Provider',
  };
  act(() => selection.setModel(model));
  act(() => renderer!.unmount());
  act(() => {
    renderer = create(<Model draft="first" agent="b" />);
  });
  expect(selection.model).toBeUndefined();
  act(() => renderer!.update(<Model draft="second" agent="a" />));
  expect(selection.model).toBeUndefined();
  act(() => renderer!.update(<Model draft="first" agent="a" />));
  expect(selection.model).toEqual(model);
  act(() => selection.setModel());
  expect(selection.model).toBeUndefined();
  expect(readRemoteDraft('first')).toBe('unsent text');
});
