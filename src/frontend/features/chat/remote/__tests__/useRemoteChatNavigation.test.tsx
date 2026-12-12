import { useEffect, useLayoutEffect, useRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  clearActiveRemoteDraft,
  readActiveRemoteDraft,
  readRemoteDraft,
  remoteDraftKey,
  type RemoteConversationSource,
  writeActiveRemoteDraft,
  writeRemoteDraftModel,
} from '@/frontend/appShell/conversation/remote';
import {
  invalidateRemoteDraftHandoffs,
  type RemoteChatTarget,
} from '@/frontend/appShell/navigation/chat';
import { CacheService, cacheService } from '@/frontend/data/CacheService';

import { useRemoteChatNavigation } from '../useRemoteChatNavigation';

jest.mock('@/frontend/components/Composer', () => ({}));
jest.mock('@/frontend/data/CacheService', () => {
  const actual = jest.requireActual('@/frontend/data/CacheService');
  const { createMMKV } = jest.requireMock('react-native-mmkv');
  const { adaptCacheStorage } = jest.requireActual('@/shared/data/cache/cacheStorage');
  const storage = adaptCacheStorage(createMMKV());
  return { ...actual, cacheService: new actual.CacheService(storage), testStorage: storage };
});

const mockSetParams = jest.fn();
let mockFocused = true;
jest.mock('expo-router', () => ({
  useNavigation: () => ({ setParams: mockSetParams }),
  useIsFocused: () => mockFocused,
}));
let submitted = false;
const source: Pick<RemoteConversationSource, 'draftScope' | 'hasSubmission' | 'ref'> = {
  draftScope: 'binding',
  ref: { kind: 'desktop', connectionId: 'desktop' },
  hasSubmission: (id) => submitted && id === 'draft',
};
let navigation: ReturnType<typeof useRemoteChatNavigation>;
let renderer: ReactTestRenderer;
function Probe({ target, draftScope }: { target: RemoteChatTarget; draftScope: string }) {
  const value = useRemoteChatNavigation(target, { ...source, draftScope });
  useLayoutEffect(() => {
    navigation = value;
  }, [value]);
  return null;
}
const draft = { connectionId: 'desktop', agentId: 'a', draftId: 'draft' };
const created = {
  inputDraftId: 'draft',
  agentId: 'a',
  conversation: {
    source: { kind: 'desktop', connectionId: 'desktop' },
    sessionId: 'created',
  },
} as const;
function saveDraft() {
  cacheService.setPersist('remote_agent.drafts', {
    [remoteDraftKey(source, 'draft:draft')]: 'unsent',
  });
  writeActiveRemoteDraft(source, { draftId: draft.draftId, agentId: draft.agentId });
}
async function render(target: RemoteChatTarget, draftScope = source.draftScope) {
  const element = <Probe target={target} draftScope={draftScope} />;
  await act(async () => {
    if (renderer) renderer.update(element);
    else renderer = create(element);
  });
}
beforeEach(() => {
  submitted = false;
  mockFocused = true;
  jest.clearAllMocks();
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined!;
  cacheService.resetForRestore();
  cacheService.cleanup();
});

it('restores the draft and Agent from persistent storage on cold desktop entry', async () => {
  saveDraft();
  cacheService.cleanup();
  const cache = jest.requireMock('@/frontend/data/CacheService');
  cache.cacheService = new CacheService(cache.testStorage);
  await render({ connectionId: 'desktop' });
  expect(navigation.identity).toBe('draft:draft');
  expect(readRemoteDraft(remoteDraftKey(source, navigation.identity))).toBe('unsent');
  expect(mockSetParams).toHaveBeenLastCalledWith({ draftId: 'draft', agentId: 'a' });
});

it('reuses a compatible draft without replacing an explicitly selected Agent', async () => {
  saveDraft();
  await render({ connectionId: 'desktop', agentId: 'a' });
  expect(navigation.draftId).toBe('draft');
  expect(mockSetParams).toHaveBeenLastCalledWith({ draftId: 'draft' });
});

it.each(['new chat', 'session created', 'submitted Agent switch'])(
  'does not restore the previous input after %s',
  async (action) => {
    saveDraft();
    await render(draft);
    await act(async () => {
      if (action === 'new chat') navigation.startNewChat();
      else if (action === 'session created')
        expect(navigation.onSessionCreated(created)).toBe(true);
      else {
        submitted = true;
        navigation.selectAgent('b');
      }
    });
    expect(readActiveRemoteDraft(source)).toBeUndefined();
    await act(async () => renderer.unmount());
    renderer = undefined!;
    submitted = false;
    await render({ connectionId: 'desktop' });
    expect(navigation.draftId).not.toBe(draft.draftId);
    expect(mockSetParams).toHaveBeenLastCalledWith({ draftId: navigation.draftId });
  },
);

it.each([
  { draftScope: 'replacement', agentId: undefined, hasSubmission: false },
  { draftScope: 'binding', agentId: 'b', hasSubmission: false },
  { draftScope: 'binding', agentId: undefined, hasSubmission: true },
])(
  'ignores an incompatible active draft on cold entry: %j',
  async ({ draftScope, agentId, hasSubmission }) => {
    saveDraft();
    submitted = hasSubmission;
    await render({ connectionId: 'desktop', agentId }, draftScope);
    expect(navigation.draftId).not.toBe(draft.draftId);
    expect(mockSetParams).toHaveBeenLastCalledWith({ draftId: navigation.draftId });
  },
);

it('gives an explicitly addressed draft priority over saved input', async () => {
  saveDraft();
  await render({ connectionId: 'desktop', draftId: 'explicit' });
  expect(navigation.identity).toBe('draft:explicit');
  expect(mockSetParams).not.toHaveBeenCalled();
});

it.each([{ connectionId: 'desktop' }, draft])(
  'restores the same composer from the shared sidebar route after a fresh mount: %j',
  async (target) => {
    await render(target);
    const identity = navigation.identity;
    const draftId = navigation.draftId;
    const returnTarget: RemoteChatTarget = JSON.parse(
      JSON.stringify({ ...target, ...mockSetParams.mock.lastCall?.[0] }),
    );
    expect(returnTarget.draftId).toBe(draftId);
    await render(returnTarget);
    expect(navigation.identity).toBe(identity);
    mockSetParams.mockClear();

    await act(async () => renderer.unmount());
    renderer = undefined!;
    await render(returnTarget);

    expect(navigation.identity).toBe(identity);
    expect(navigation.draftId).toBe(draftId);
    expect(returnTarget.connectionId).toBe(target.connectionId);
    expect(mockSetParams).not.toHaveBeenCalled();
  },
);

it('returns to an existing session without carrying an obsolete draft identity', async () => {
  const target = { ...draft, sessionId: 'existing' };
  await render(target);
  const returnTarget: RemoteChatTarget = JSON.parse(
    JSON.stringify({ ...target, ...mockSetParams.mock.lastCall?.[0] }),
  );
  expect(returnTarget).toEqual({ connectionId: 'desktop', agentId: 'a', sessionId: 'existing' });

  await act(async () => renderer.unmount());
  renderer = undefined!;
  await render(returnTarget);
  expect(navigation.identity).toBe('session:existing');
});

it('publishes an implicit draft only while its chat route is focused', async () => {
  mockFocused = false;
  await render({ connectionId: 'desktop' });
  const draftId = navigation.draftId;
  expect(mockSetParams).not.toHaveBeenCalled();

  mockFocused = true;
  await render({ connectionId: 'desktop' });
  expect(mockSetParams).toHaveBeenLastCalledWith({ draftId });
});

it('retargets an unsent draft without changing its composer or desktop identity', async () => {
  saveDraft();
  await render(draft);
  const identity = navigation.identity;
  await act(async () => navigation.selectAgent('b'));
  expect(mockSetParams).toHaveBeenLastCalledWith({
    ...draft,
    agentId: 'b',
    sessionId: undefined,
  });
  await render(mockSetParams.mock.lastCall![0]);
  expect(navigation.identity).toBe(identity);
  expect(navigation.draftId).toBe('draft');
  expect(readActiveRemoteDraft(source)).toEqual({ draftId: 'draft', agentId: 'b' });
  expect(mockSetParams).toHaveBeenCalledTimes(1);
});

it('separates a submitted draft and rejects its late result even before route rendering', async () => {
  await render(draft);
  const oldResult = navigation.onSessionCreated;
  // Admission is newer than the rendered header.
  submitted = true;
  await act(async () => navigation.selectAgent('b'));
  const target = mockSetParams.mock.lastCall![0];
  expect(target).toMatchObject({ connectionId: 'desktop', agentId: 'b', sessionId: undefined });
  expect(target.draftId).not.toBe('draft');
  expect(oldResult(created)).toBe(false);
  await render(target);
  expect(oldResult(created)).toBe(false);
  expect(mockSetParams).toHaveBeenCalledTimes(1);
});

it('selecting from an existing conversation opens a new draft instead of changing its Agent', async () => {
  await render({ connectionId: 'desktop', sessionId: 'existing' });
  await act(async () => navigation.selectAgent('b'));
  expect(mockSetParams).toHaveBeenLastCalledWith({
    connectionId: 'desktop',
    agentId: 'b',
    sessionId: undefined,
    draftId: expect.any(String),
  });
});

it('accepts only the current focused draft handoff and preserves its composer across creation', async () => {
  await render(draft);
  const identity = navigation.identity;
  await act(async () => {
    expect(navigation.onSessionCreated(created)).toBe(true);
  });
  expect(mockSetParams).toHaveBeenCalledWith({ sessionId: 'created', draftId: undefined });
  await render({ ...draft, sessionId: 'created', draftId: undefined });
  expect(navigation.identity).toBe(identity);
  const result = navigation.onSessionCreated;
  await act(async () => renderer.unmount());
  renderer = undefined!;
  expect(result(created)).toBe(false);
});

it('hands off an adopted start without transferring the viewing draft or clearing its saved choice', async () => {
  const b = { ...draft, draftId: 'b', agentId: 'other' };
  const keyA = remoteDraftKey(source, 'draft:draft');
  const keyB = remoteDraftKey(source, 'draft:b');
  const model = { providerId: 'provider', modelId: 'm', providerName: 'Provider', name: 'Model' };
  writeRemoteDraftModel(keyA, 'a', model);
  writeRemoteDraftModel(keyB, 'other', model);
  cacheService.setPersist('remote_agent.drafts', { [keyB]: 'unsent B' });
  writeActiveRemoteDraft(source, { draftId: b.draftId, agentId: b.agentId });
  await render(b);
  const identityB = navigation.identity;
  await act(async () => {
    expect(navigation.onSessionCreated(created)).toBe(true);
  });
  expect(mockSetParams).toHaveBeenCalledWith({
    agentId: 'a',
    sessionId: 'created',
    draftId: undefined,
  });
  await render({ ...b, agentId: 'a', draftId: undefined, sessionId: 'created' });
  expect(navigation.identity).toBe('session:created');
  await render(b);
  expect(navigation.identity).toBe(identityB);
  expect(cacheService.getPersist('remote_agent.draft_models')[keyA]).toBeUndefined();
  expect(cacheService.getPersist('remote_agent.draft_models')[keyB]).toEqual({
    agentId: 'other',
    model,
  });
  expect(cacheService.getPersist('remote_agent.drafts')[keyB]).toBe('unsent B');
  expect(readActiveRemoteDraft(source)).toEqual({ draftId: b.draftId, agentId: b.agentId });
});

it('preserves saved input for legacy handoffs with no recorded owner', async () => {
  const key = remoteDraftKey(source, 'draft:draft');
  const model = { providerId: 'legacy', providerName: 'Legacy', modelId: 'm', name: 'M' };
  writeRemoteDraftModel(key, 'a', model);
  await render(draft);
  await act(async () => {
    expect(navigation.onSessionCreated({ ...created, inputDraftId: undefined })).toBe(true);
  });
  expect(cacheService.getPersist('remote_agent.draft_models')[key]?.model).toEqual(model);
  await render({ ...draft, draftId: undefined, sessionId: 'created' });
  expect(navigation.identity).toBe('session:created');
});

it('new chat invalidates a pending handoff synchronously and clears sessionId on the screen', async () => {
  await render({ connectionId: 'desktop', sessionId: 'existing' });
  await act(async () => navigation.startNewChat('a'));
  expect(mockSetParams).toHaveBeenLastCalledWith({
    connectionId: 'desktop',
    agentId: 'a',
    sessionId: undefined,
    draftId: expect.any(String),
  });

  mockSetParams.mockClear();
  await render(draft);
  const result = navigation.onSessionCreated;
  await act(async () => navigation.startNewChat('a'));
  expect(result(created)).toBe(false);
  expect(mockSetParams.mock.lastCall![0]).toMatchObject({
    connectionId: 'desktop',
    agentId: 'a',
    sessionId: undefined,
  });
  expect(mockSetParams.mock.lastCall![0].draftId).not.toBe('draft');
});

it('accepts recovered creation from a child effect after mount, and ignores it while blurred', async () => {
  function Recovery({ onCreated }: { onCreated: typeof navigation.onSessionCreated }) {
    const initialResponse = useRef(onCreated);
    useEffect(() => {
      initialResponse.current(created);
    }, []);
    return null;
  }
  function RecoveringRoute() {
    const value = useRemoteChatNavigation(draft, source);
    useLayoutEffect(() => {
      navigation = value;
    }, [value]);
    return <Recovery onCreated={value.onSessionCreated} />;
  }
  await act(async () => {
    renderer = create(<RecoveringRoute />);
  });
  expect(mockSetParams).toHaveBeenCalledTimes(1);
  mockFocused = false;
  await render(draft);
  expect(navigation.onSessionCreated(created)).toBe(false);
  expect(mockSetParams).toHaveBeenCalledTimes(1);
});

it('synchronously invalidates pending draft handoffs before React commits a sidebar new-session route', async () => {
  await render(draft);
  const lateCallback = navigation.onSessionCreated;

  invalidateRemoteDraftHandoffs();

  expect(lateCallback(created)).toBe(false);
  expect(mockSetParams).not.toHaveBeenCalled();

  const nextDraft = { connectionId: 'desktop', agentId: 'b', draftId: 'draft-2' };
  await render(nextDraft);
  const nextCreated = {
    ...created,
    inputDraftId: 'draft-2',
    agentId: 'b',
    conversation: {
      source: { kind: 'desktop' as const, connectionId: 'desktop' },
      sessionId: 'created-2',
    },
  };
  await act(async () => {
    expect(navigation.onSessionCreated(nextCreated)).toBe(true);
  });
  expect(mockSetParams).toHaveBeenCalledWith({ sessionId: 'created-2', draftId: undefined });
});

it('clears an older active draft when sidebar new-chat opens a fresh empty draft route', async () => {
  saveDraft();
  await render(draft);
  invalidateRemoteDraftHandoffs();
  await render({ connectionId: 'desktop', agentId: 'b', draftId: 'draft-2' });
  expect(readActiveRemoteDraft(source)).toBeUndefined();

  await act(async () => renderer.unmount());
  renderer = undefined!;
  await render({ connectionId: 'desktop' });
  expect(navigation.draftId).not.toBe(draft.draftId);
  expect(navigation.draftId).not.toBe('draft-2');
});

it('re-resolves the active draft when a reused screen re-enters the implicit desktop home', async () => {
  saveDraft();
  await render({ connectionId: 'desktop' });
  expect(navigation.draftId).toBe('draft');
  await render({ ...draft, agentId: 'a' });

  const keyB = remoteDraftKey(source, 'draft:draft-b');
  cacheService.setPersist('remote_agent.drafts', { [keyB]: 'second draft' });
  writeActiveRemoteDraft(source, { draftId: 'draft-b', agentId: 'b' });
  mockSetParams.mockClear();

  await render({ connectionId: 'desktop' });
  expect(navigation.draftId).toBe('draft-b');
  expect(mockSetParams).toHaveBeenLastCalledWith({ draftId: 'draft-b', agentId: 'b' });

  await render({ connectionId: 'desktop', sessionId: 'existing' });
  clearActiveRemoteDraft(source);
  mockSetParams.mockClear();

  await render({ connectionId: 'desktop' });
  expect(navigation.draftId).not.toBe('draft');
  expect(navigation.draftId).not.toBe('draft-b');
  expect(mockSetParams).toHaveBeenLastCalledWith({ draftId: navigation.draftId });
});
