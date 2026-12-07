import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentAvatar } from '../components/AgentAvatar';

jest.mock('@/assets/avatars/deepseek.webp', () => 73);
jest.mock('@cherrystudio/app-icons/icons/bot', () => {
  const React = jest.requireActual('react');
  return function MockBotIcon(props: object) {
    return React.createElement('bot-icon', props);
  };
});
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
afterEach(() => act(() => tree?.unmount()));

test('renders the full desktop emoji rather than the Agent name initial', () => {
  act(() => {
    tree = create(<AgentAvatar name="Developer" emoji=" 🧑🏽‍💻 " size={28} />);
  });
  expect(tree.root.findByType('avatar-fallback' as never).props.children).toBe('🧑🏽‍💻');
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
  act(() => tree.update(<AgentAvatar name="Developer" emoji="🤖" uri="file:///avatar.png" />));
  expect(tree.root.findAllByType('avatar-image' as never)).toHaveLength(1);
  expect(tree.root.findAllByType('avatar-fallback' as never)).toHaveLength(0);
});

test('renders the bundled DeepSeek avatar until a custom image is selected', () => {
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
});

test('renders a neutral bot glyph instead of initial text when fallback="bot" has no uri', () => {
  act(() => {
    tree = create(<AgentAvatar fallback="bot" name="Cloud Analyst" size={96} />);
  });
  const fallback = tree.root.findByType('avatar-fallback' as never);
  const botIcon = fallback.findByType('bot-icon' as never);
  expect(typeof fallback.props.children).not.toBe('string');
  expect(botIcon.props.size).toBe(50);
  expect(botIcon.props.strokeWidth).toBe(1.5);

  act(() => {
    tree.update(
      <AgentAvatar
        fallback="bot"
        name="Cloud Analyst"
        size={96}
        uri="data:image/png;base64,AAAA"
      />,
    );
  });
  expect(tree.root.findByType('avatar-image' as never).props.source).toEqual({
    uri: 'data:image/png;base64,AAAA',
  });
  expect(tree.root.findAllByType('avatar-fallback' as never)).toHaveLength(0);
});
