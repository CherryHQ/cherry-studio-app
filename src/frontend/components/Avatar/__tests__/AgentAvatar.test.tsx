import { IdentityAvatar } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentEmojiAvatarSchema } from '@/shared/data/types/agent';

import { AgentAvatar } from '../components/AgentAvatar';

jest.mock('@/assets/avatars/deepseek.webp', () => 73);
jest.mock('@cherrystudio/ui/layout', () => ({
  avatarMetrics: {
    mirror: { width: 52, height: 52 },
  },
}));
jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  return {
    AvatarMirror: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement('avatar-mirror', props, children),
    CherryIpAvatar: (props: object) => React.createElement('cherry-ip-avatar', props),
    MotionAvatar: (props: object) => React.createElement('motion-avatar', props),
    IdentityAvatar: ({
      fallbackContent,
      source,
    }: {
      fallbackContent?: ReactNode;
      source?: unknown;
    }) => (source ? null : (fallbackContent ?? null)),
    Profile: { avatarSize: 96 },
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
  expect(face().bare).toBe(true);
  expect(face().emoji).toBe('🧑🏽‍💻');
  expect(parse).not.toHaveBeenCalled();
});

test.each([
  { props: { name: 'developer' } },
  { props: { name: ' 周报助手' } },
  { props: { name: '', emoji: '   ' } },
  { props: { name: 'Developer', avatar: 'managed-file-id' } },
])('defaults empty or unresolved avatars to static red mochi: $props', ({ props }) => {
  act(() => {
    tree = create(<AgentAvatar {...props} />);
  });
  expect(face().bare).toBe(true);
  expect(tree.root.findByType('cherry-ip-avatar' as never).props).toMatchObject({
    outfit: 'mochi',
    color: 'cherry',
    animated: false,
    size: 40,
    state: 'idle',
  });
});

test.each([
  { expected: '👨‍💼', props: { name: 'Product Manager', avatar: '👨‍💼' } },
  { expected: '🧑🏽‍💻', props: { name: 'Developer', avatar: '🧑🏽‍💻' } },
])(
  'renders persisted emoji avatars cleanly without background fill: $props',
  ({ expected, props }) => {
    act(() => {
      tree = create(<AgentAvatar {...props} />);
    });
    expect(face().bare).toBe(true);
    expect(face().emoji).toBe(expected);
    expect(tree.root.findAllByType('cherry-ip-avatar' as never)).toHaveLength(0);
  },
);

test('resolved image takes precedence over emoji while local Cherry emoji still renders', () => {
  act(() => {
    tree = create(<AgentAvatar name="Developer" avatar="🍒" />);
  });
  expect(face().emoji).toBe('🍒');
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

test('renders Cherry IP presets statically by default at full size and degrades unknown slugs safely', () => {
  const parse = jest.spyOn(AgentEmojiAvatarSchema, 'safeParse');
  act(() => {
    tree = create(<AgentAvatar name="Explorer" avatar="cherry-ip:whale:cobalt" size={40} />);
  });

  const ip = tree.root.findByType('cherry-ip-avatar' as never);
  expect(ip.props).toMatchObject({
    outfit: 'whale',
    color: 'cobalt',
    animated: false,
    size: 40,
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

test('detail variant defaults to animated bare presentation at Profile size', () => {
  act(() => {
    tree = create(<AgentAvatar name="Detail Bot" variant="detail" />);
  });

  expect(face().bare).toBe(true);
  expect(face().size).toBe(96);
  expect(tree.root.findByType('cherry-ip-avatar' as never).props).toMatchObject({
    outfit: 'mochi',
    color: 'cherry',
    animated: true,
    size: 96,
  });
});

test('mirror variant triggers playful tap reactions while letting live cherryState take precedence', () => {
  jest.useFakeTimers();
  const onPress = jest.fn();

  try {
    act(() => {
      tree = create(<AgentAvatar name="Mirror Bot" onPress={onPress} variant="mirror" />);
    });

    const mirror = tree.root.findByType('avatar-mirror' as never);
    expect(mirror.props).toMatchObject({
      accessibilityLabel: 'Mirror Bot',
      active: false,
      height: 52,
      width: 52,
    });
    expect(tree.root.findByType('cherry-ip-avatar' as never).props).toMatchObject({
      outfit: 'mochi',
      color: 'cherry',
      animated: true,
      reactionTrigger: 0,
      state: 'idle',
    });

    act(() => mirror.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    const afterTap = tree.root.findByType('cherry-ip-avatar' as never).props;
    expect(afterTap.reactionTrigger).toBe(1);
    expect(['success', 'thinking', 'searching', 'running']).toContain(afterTap.state);

    act(() => {
      tree.update(
        <AgentAvatar cherryState="thinking" name="Mirror Bot" onPress={onPress} variant="mirror" />,
      );
    });
    expect(tree.root.findByType('avatar-mirror' as never).props.active).toBe(true);
    expect(tree.root.findByType('cherry-ip-avatar' as never).props.state).toBe('thinking');

    act(() => {
      tree.update(
        <AgentAvatar
          animated={false}
          cherryState="thinking"
          name="Mirror Bot"
          onPress={onPress}
          variant="mirror"
        />,
      );
    });
    expect(tree.root.findByType('avatar-mirror' as never).props.active).toBe(false);
    expect(tree.root.findByType('cherry-ip-avatar' as never).props.animated).toBe(false);

    act(() => {
      tree.update(
        <AgentAvatar
          cherryState="idle"
          name="Mirror Bot"
          onPress={onPress}
          uri="file:///portrait.png"
          variant="mirror"
        />,
      );
    });
    expect(tree.root.findByType('avatar-mirror' as never).props.source).toEqual({
      uri: 'file:///portrait.png',
    });
    expect(tree.root.findAllByType('cherry-ip-avatar' as never)).toHaveLength(0);
  } finally {
    jest.useRealTimers();
  }
});

test('keeps list variant strictly static poster.webp without mounting MotionAvatar', () => {
  act(() => {
    tree = create(
      <AgentAvatar
        motionFrame="bare"
        motionUri="file:///agent-avatars/fox.cavatar"
        name="Fox Bot"
        uri="file:///cache/fox.poster.webp"
        variant="list"
      />,
    );
  });
  expect(face().source).toEqual({ uri: 'file:///cache/fox.poster.webp' });
  expect(tree.root.findAllByType('motion-avatar' as never)).toHaveLength(0);
});

test('mounts MotionAvatar inside AvatarMirror using bare or circle contentKind', () => {
  act(() => {
    tree = create(
      <AgentAvatar
        cherryState="thinking"
        motionFrame="bare"
        motionUri="file:///agent-avatars/fox.cavatar"
        name="Fox Bot"
        uri="file:///cache/fox.poster.webp"
        variant="mirror"
      />,
    );
  });
  expect(tree.root.findByType('avatar-mirror' as never).props).toMatchObject({
    active: true,
    contentKind: 'vector',
    source: undefined,
  });
  expect(tree.root.findByType('motion-avatar' as never).props).toMatchObject({
    animated: true,
    posterUri: 'file:///cache/fox.poster.webp',
    state: 'thinking',
    uri: 'file:///agent-avatars/fox.cavatar',
  });

  act(() => {
    tree.update(
      <AgentAvatar
        cherryState="idle"
        motionFrame="circle"
        motionUri="file:///agent-avatars/fox.cavatar"
        name="Fox Bot"
        uri="file:///cache/fox.poster.webp"
        variant="mirror"
      />,
    );
  });
  expect(tree.root.findByType('avatar-mirror' as never).props.contentKind).toBe('image');
});
