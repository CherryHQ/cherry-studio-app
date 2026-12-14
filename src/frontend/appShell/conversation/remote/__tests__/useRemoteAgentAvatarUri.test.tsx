import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { RemoteAgentAvatar } from '@/shared/contracts/remoteAgent';

import type { ConversationCatalog } from '../../contracts';
import { useRemoteAgentAvatarUri } from '../useRemoteAgentAvatarUri';

let mockTheme: 'light' | 'dark';
jest.mock('uniwind', () => ({ useUniwind: () => ({ theme: mockTheme }) }));

const lightDigest = 'a'.repeat(64);
const darkDigest = 'b'.repeat(64);
const light = { mediaType: 'image/webp', lightDigest } satisfies RemoteAgentAvatar;
const themed = { ...light, darkDigest };
const avatarUri = (digest: string) => `file:///cache/${digest}.webp`;

let renderer: ReactTestRenderer;
function Probe({ avatar, catalog }: { avatar?: RemoteAgentAvatar; catalog: ConversationCatalog }) {
  return <Text>{useRemoteAgentAvatarUri(avatar, catalog) ?? 'fallback'}</Text>;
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
