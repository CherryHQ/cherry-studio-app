import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentEmojiAvatarSchema } from '@/shared/data/types/agent';

import { AgentAvatar } from '../components/AgentAvatar';

jest.mock('@/assets/avatars/deepseek.webp', () => 73);
jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  return {
    Avatar: Object.assign((props: object) => React.createElement('avatar', props), {
      Image: (props: object) => React.createElement('avatar-image', props),
      Fallback: (props: object) => React.createElement('avatar-fallback', props),
    }),
  };
});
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
  expect(tree.root.findByType('avatar-fallback' as never).props.children).toBe('🧑🏽‍💻');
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
    expect(tree.root.findByType('avatar-fallback' as never).props.children).toBe(expected);
  },
);
test('resolved image takes precedence over emoji while local Cherry emoji still renders', () => {
  act(() => {
    tree = create(<AgentAvatar name="Developer" avatar="🍒" />);
  });
  expect(tree.root.findByType('avatar-fallback' as never).props.children).toBe('🍒');
  const parse = jest.spyOn(AgentEmojiAvatarSchema, 'safeParse');
  act(() => tree.update(<AgentAvatar name="Developer" avatar="🍒" uri="file:///avatar.png" />));
  expect(tree.root.findAllByType('avatar-image' as never)).toHaveLength(1);
  expect(tree.root.findAllByType('avatar-fallback' as never)).toHaveLength(0);
  expect(parse).not.toHaveBeenCalled();
});

test('renders the bundled DeepSeek avatar until a custom image is selected', () => {
  const parse = jest.spyOn(AgentEmojiAvatarSchema, 'safeParse');
  act(() => {
    tree = create(<AgentAvatar name="DeepSeek" avatar="builtin:deepseek" />);
  });
  expect(tree.root.findByType('avatar-image' as never).props.source).toBe(73);
  expect(tree.root.findAllByType('avatar-fallback' as never)).toHaveLength(0);
  act(() =>
    tree.update(
      <AgentAvatar name="DeepSeek" avatar="builtin:deepseek" uri="file:///custom.webp" />,
    ),
  );
  expect(tree.root.findByType('avatar-image' as never).props.source).toEqual({
    uri: 'file:///custom.webp',
  });
  expect(parse).not.toHaveBeenCalled();
});
