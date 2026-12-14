import { IdentityAvatar } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentEmojiAvatarSchema } from '@/shared/data/types/agent';

import { AgentAvatar } from '../components/AgentAvatar';

jest.mock('@/assets/avatars/deepseek.webp', () => 73);
jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  return {
    CherryIpAvatar: (props: object) => React.createElement('cherry-ip-avatar', props),
    IdentityAvatar: ({
      fallbackContent,
      source,
    }: {
      fallbackContent?: ReactNode;
      source?: unknown;
    }) => (source ? null : (fallbackContent ?? null)),
  };
});
function face() {
  return tree.root.findByType(IdentityAvatar).props;
}
let tree: ReactTestRenderer;
afterEach(() => {
  act(() => tree?.unmount());
  jest.restoreAllMocks();
});

test('renders the full desktop emoji rather than the Agent name initial', () => {
  const parse = jest.spyOn(AgentEmojiAvatarSchema, 'safeParse');
  act(() => {
    tree = create(<AgentAvatar name="Developer" avatar="🍒" emoji=" 🧑🏽‍💻 " size={28} />);
  });
  expect(face().emoji ?? face().initial).toBe('🧑🏽‍💻');
  expect(parse).not.toHaveBeenCalled();
});
test.each([
  { expected: 'D', props: { name: 'developer' } },
  { expected: '周', props: { name: ' 周报助手' } },
  { expected: '', props: { name: '', emoji: '   ' } },
  { expected: 'D', props: { name: 'Developer', avatar: 'managed-file-id' } },
  { expected: '👨‍💼', props: { name: 'Product Manager', avatar: '👨‍💼' } },
  { expected: '🧑🏽‍💻', props: { name: 'Developer', avatar: '🧑🏽‍💻' } },
])(
  'resolves avatar content without displaying managed file references: $props',
  ({ expected, props }) => {
    act(() => {
      tree = create(<AgentAvatar {...props} />);
    });
    expect(face().emoji ?? face().initial).toBe(expected);
  },
);
test('resolved image takes precedence over emoji while local Cherry emoji still renders', () => {
  act(() => {
    tree = create(<AgentAvatar name="Developer" avatar="🍒" />);
  });
  expect(face().emoji ?? face().initial).toBe('🍒');
  const parse = jest.spyOn(AgentEmojiAvatarSchema, 'safeParse');
  act(() => tree.update(<AgentAvatar name="Developer" avatar="🍒" uri="file:///avatar.png" />));
  expect(face().source).toEqual({ uri: 'file:///avatar.png' });
  expect(face().emoji).toBeUndefined();
  expect(parse).not.toHaveBeenCalled();
});

test('renders the bundled DeepSeek avatar until a custom image is selected', () => {
  const parse = jest.spyOn(AgentEmojiAvatarSchema, 'safeParse');
  act(() => {
    tree = create(<AgentAvatar name="DeepSeek" avatar="builtin:deepseek" />);
  });
  expect(face().source).toBe(73);
  expect(face().emoji).toBeUndefined();
  act(() =>
    tree.update(
      <AgentAvatar name="DeepSeek" avatar="builtin:deepseek" uri="file:///custom.webp" />,
    ),
  );
  expect(face().source).toEqual({
    uri: 'file:///custom.webp',
  });
  expect(parse).not.toHaveBeenCalled();
});

test('renders Cherry IP presets statically by default and degrades unknown future slugs safely', () => {
  const parse = jest.spyOn(AgentEmojiAvatarSchema, 'safeParse');
  act(() => {
    tree = create(<AgentAvatar name="Explorer" avatar="cherry-ip:whale:cobalt" size={40} />);
  });

  const ip = tree.root.findByType('cherry-ip-avatar' as never);
  expect(ip.props).toMatchObject({
    outfit: 'whale',
    color: 'cobalt',
    animated: false,
    size: 34,
    state: 'idle',
  });
  expect(parse).not.toHaveBeenCalled();

  act(() => {
    tree.update(<AgentAvatar name="Explorer" emoji="cherry-ip:future-bot:neon" size={40} />);
  });
  expect(tree.root.findByType('cherry-ip-avatar' as never).props).toMatchObject({
    outfit: 'sprout',
    color: 'cherry',
  });

  act(() => {
    tree.update(
      <AgentAvatar name="Explorer" avatar="cherry-ip:whale:cobalt" uri="file:///custom.webp" />,
    );
  });
  expect(tree.root.findAllByType('cherry-ip-avatar' as never)).toHaveLength(0);
  expect(face().source).toEqual({
    uri: 'file:///custom.webp',
  });
});
