import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { RemoteAgentAvatar } from '@/shared/contracts/remoteAgent';

import type { Availability, ConversationCatalog, ConversationSource } from '../../contracts';
import { ConversationSourceScope } from '../../ConversationSourceBoundary';
import { createConversationState } from '../../conversationState';
import { useRemoteAgentAvatarUri } from '../useRemoteAgentAvatarUri';

let mockTheme: 'light' | 'dark';
jest.mock('uniwind', () => ({ useUniwind: () => ({ theme: mockTheme }) }));

const lightDigest = 'a'.repeat(64);
const darkDigest = 'b'.repeat(64);
const light = { mediaType: 'image/webp', lightDigest } satisfies RemoteAgentAvatar;
const themed = { ...light, darkDigest };
const avatarUri = (digest: string) => `file:///cache/${digest}.webp`;

let renderer: ReactTestRenderer;
function Probe({
  avatar,
  catalog,
  enabled,
  state,
}: {
  avatar?: RemoteAgentAvatar;
  catalog: ConversationCatalog;
  enabled?: boolean;
  state?: ConversationSource['state'];
}) {
  return <Text>{useRemoteAgentAvatarUri(avatar, catalog, state, enabled) ?? 'fallback'}</Text>;
}

const catalogQueries = {
  listAgents: async () => ({ items: [] }),
  listSessions: async () => ({ items: [] }),
};
const shown = () => renderer.root.findByType(Text).props.children;
afterEach(() => act(() => renderer.unmount()));

it('renders cached variants immediately and uses the light variant when dark is absent', () => {
  const read = jest.fn();
  const catalog = { ...catalogQueries, readAgentAvatar: read, peekAgentAvatarUri: avatarUri };
  mockTheme = 'light';
  act(() => {
    renderer = create(<Probe avatar={themed} catalog={catalog} />);
  });
  expect(shown()).toBe(avatarUri(lightDigest));

  mockTheme = 'dark';
  act(() => renderer.update(<Probe avatar={themed} catalog={catalog} />));
  expect(shown()).toBe(avatarUri(darkDigest));
  act(() => renderer.update(<Probe avatar={light} catalog={catalog} />));
  expect(shown()).toBe(avatarUri(lightDigest));
  expect(read).not.toHaveBeenCalled();
});

it('aborts the stale variant and displays only the result for the active digest', async () => {
  const lightReply = Promise.withResolvers<string>();
  const darkReply = Promise.withResolvers<string>();
  const readAgentAvatar = jest.fn((digest: string, _signal: AbortSignal) =>
    digest === lightDigest ? lightReply.promise : darkReply.promise,
  );
  const catalog = { ...catalogQueries, readAgentAvatar };
  mockTheme = 'light';
  act(() => {
    renderer = create(<Probe avatar={themed} catalog={catalog} />);
  });
  expect(shown()).toBe('fallback');

  mockTheme = 'dark';
  act(() => renderer.update(<Probe avatar={themed} catalog={catalog} />));
  expect(readAgentAvatar.mock.calls[0]?.[1].aborted).toBe(true);
  await act(async () => lightReply.resolve(avatarUri(lightDigest)));
  expect(shown()).toBe('fallback');

  await act(async () => darkReply.resolve(avatarUri(darkDigest)));
  expect(shown()).toBe(avatarUri(darkDigest));
});

it('retries unresolved avatars once the conversation source becomes enabled and clears stale images if reconnect drops avatar support', async () => {
  mockTheme = 'light';
  const state = createConversationState<{ availability: Availability }>({
    availability: { state: 'disabled', reason: 'offline' },
  });
  const readAgentAvatar = jest
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(avatarUri(lightDigest))
    .mockResolvedValueOnce(undefined);
  const catalog: ConversationCatalog = { ...catalogQueries, readAgentAvatar };
  const source = {
    scope: 'scope-1',
    ref: { kind: 'desktop', connectionId: 'pc-1' },
    state,
    catalog,
    openSession: jest.fn(),
    dispose: jest.fn(),
  } as unknown as ConversationSource;

  await act(async () => {
    renderer = create(
      <ConversationSourceScope value={source}>
        <Probe avatar={light} catalog={catalog} />
      </ConversationSourceScope>,
    );
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(1);
  expect(shown()).toBe('fallback');

  await act(async () => {
    state.set({ availability: { state: 'enabled' } });
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(2);
  expect(shown()).toBe(avatarUri(lightDigest));

  // Going offline keeps the resolved image without reading; reconnecting to an incapable desktop
  // re-verifies once and falls back to emoji.
  await act(async () => {
    state.set({ availability: { state: 'disabled', reason: 'offline' } });
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(2);
  expect(shown()).toBe(avatarUri(lightDigest));

  await act(async () => {
    state.set({ availability: { state: 'enabled' } });
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(3);
  expect(shown()).toBe('fallback');
});

it('serves an offline disk-cached avatar immediately and skips refetching when peek confirms cache on reconnect', async () => {
  mockTheme = 'light';
  const state = createConversationState<{ availability: Availability }>({
    availability: { state: 'disabled', reason: 'offline' },
  });
  let memoryCached: string | undefined;
  const readAgentAvatar = jest.fn(async () => {
    memoryCached = avatarUri(lightDigest);
    return memoryCached;
  });
  const catalog: ConversationCatalog = {
    ...catalogQueries,
    peekAgentAvatarUri: () => memoryCached,
    readAgentAvatar,
  };
  const source = {
    scope: 'scope-2',
    ref: { kind: 'desktop', connectionId: 'pc-1' },
    state,
    catalog,
    openSession: jest.fn(),
    dispose: jest.fn(),
  } as unknown as ConversationSource;

  await act(async () => {
    renderer = create(
      <ConversationSourceScope value={source}>
        <Probe avatar={light} catalog={catalog} />
      </ConversationSourceScope>,
    );
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(1);
  expect(shown()).toBe(avatarUri(lightDigest));

  await act(async () => {
    state.set({ availability: { state: 'enabled' } });
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(1);
  expect(shown()).toBe(avatarUri(lightDigest));
});

it('retries on reconnect through an explicit state handle outside ConversationSourceScope', async () => {
  mockTheme = 'light';
  const state = createConversationState<{ availability: Availability }>({
    availability: { state: 'disabled', reason: 'offline' },
  });
  const readAgentAvatar = jest
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(avatarUri(lightDigest));
  const catalog: ConversationCatalog = { ...catalogQueries, readAgentAvatar };

  await act(async () => {
    renderer = create(<Probe avatar={light} catalog={catalog} state={state} />);
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(1);
  expect(shown()).toBe('fallback');

  await act(async () => {
    state.set({ availability: { state: 'enabled' } });
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(2);
  expect(shown()).toBe(avatarUri(lightDigest));
});

it('does not treat a cancelled in-flight read as settled when transitioning to disabled', async () => {
  mockTheme = 'light';
  const state = createConversationState<{ availability: Availability }>({
    availability: { state: 'enabled' },
  });
  const firstRead = Promise.withResolvers<string | undefined>();
  const secondRead = Promise.withResolvers<string | undefined>();
  const readAgentAvatar = jest
    .fn()
    .mockReturnValueOnce(firstRead.promise)
    .mockReturnValueOnce(secondRead.promise);
  const catalog: ConversationCatalog = { ...catalogQueries, readAgentAvatar };

  await act(async () => {
    renderer = create(<Probe avatar={light} catalog={catalog} state={state} />);
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(1);

  await act(async () => {
    state.set({ availability: { state: 'disabled', reason: 'offline' } });
  });
  expect(readAgentAvatar.mock.calls[0]?.[1].aborted).toBe(true);
  expect(readAgentAvatar).toHaveBeenCalledTimes(2);

  await act(async () => firstRead.resolve(undefined));
  await act(async () => secondRead.resolve(avatarUri(lightDigest)));
  expect(shown()).toBe(avatarUri(lightDigest));
});

it('skips source state subscriptions and aborts pending reads when disabled or without a remote avatar', async () => {
  mockTheme = 'light';
  const subscribe = jest.fn(() => () => {});
  const state = {
    getSnapshot: () => ({ availability: { state: 'enabled' as const } }),
    subscribe,
  };
  const pending = Promise.withResolvers<string | undefined>();
  const readAgentAvatar = jest.fn((_digest: string, _signal: AbortSignal) => pending.promise);
  const catalog: ConversationCatalog = {
    ...catalogQueries,
    readAgentAvatar,
  };

  act(() => {
    renderer = create(<Probe avatar={undefined} catalog={catalog} state={state} />);
  });
  act(() => {
    renderer.update(<Probe avatar={light} catalog={catalog} enabled={false} state={state} />);
  });
  expect(subscribe).not.toHaveBeenCalled();
  expect(readAgentAvatar).not.toHaveBeenCalled();

  await act(async () => {
    renderer.update(<Probe avatar={light} catalog={catalog} enabled state={state} />);
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(1);

  await act(async () => {
    renderer.update(<Probe avatar={light} catalog={catalog} enabled={false} state={state} />);
  });
  expect(readAgentAvatar.mock.calls[0]?.[1].aborted).toBe(true);
});

it('re-verifies stale resolved images when re-enabled after hidden reconnect drops avatar support', async () => {
  mockTheme = 'light';
  const state = createConversationState<{ availability: Availability }>({
    availability: { state: 'enabled' },
  });
  let supportsAvatars = true;
  let memoryCached: string | undefined;
  const readAgentAvatar = jest.fn(async () => {
    if (!supportsAvatars) return undefined;
    memoryCached = avatarUri(lightDigest);
    return memoryCached;
  });
  const catalog: ConversationCatalog = {
    ...catalogQueries,
    peekAgentAvatarUri: () => (supportsAvatars ? memoryCached : undefined),
    readAgentAvatar,
  };

  await act(async () => {
    renderer = create(<Probe avatar={light} catalog={catalog} enabled state={state} />);
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(1);
  expect(shown()).toBe(avatarUri(lightDigest));

  await act(async () => {
    renderer.update(<Probe avatar={light} catalog={catalog} enabled={false} state={state} />);
  });
  await act(async () => {
    state.set({ availability: { state: 'disabled', reason: 'offline' } });
    supportsAvatars = false;
    state.set({ availability: { state: 'enabled' } });
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(1);

  await act(async () => {
    renderer.update(<Probe avatar={light} catalog={catalog} enabled state={state} />);
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(2);
  expect(shown()).toBe('fallback');
});

it('re-verifies stale resolved images after switching through an emoji-only agent during reconnect', async () => {
  mockTheme = 'light';
  const state = createConversationState<{ availability: Availability }>({
    availability: { state: 'enabled' },
  });
  let supportsAvatars = true;
  let memoryCached: string | undefined;
  const readAgentAvatar = jest.fn(async () => {
    if (!supportsAvatars) return undefined;
    memoryCached = avatarUri(lightDigest);
    return memoryCached;
  });
  const catalog: ConversationCatalog = {
    ...catalogQueries,
    peekAgentAvatarUri: () => (supportsAvatars ? memoryCached : undefined),
    readAgentAvatar,
  };

  await act(async () => {
    renderer = create(<Probe avatar={light} catalog={catalog} state={state} />);
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(1);
  expect(shown()).toBe(avatarUri(lightDigest));

  await act(async () => {
    renderer.update(<Probe avatar={undefined} catalog={catalog} state={state} />);
  });
  await act(async () => {
    state.set({ availability: { state: 'disabled', reason: 'offline' } });
    supportsAvatars = false;
    state.set({ availability: { state: 'enabled' } });
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(1);

  await act(async () => {
    renderer.update(<Probe avatar={light} catalog={catalog} state={state} />);
  });
  expect(readAgentAvatar).toHaveBeenCalledTimes(2);
  expect(shown()).toBe('fallback');
});
