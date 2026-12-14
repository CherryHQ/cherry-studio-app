import { IdentityAvatar } from '@cherrystudio/ui/components';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentEmojiAvatarSchema } from '@/shared/data/types/agent';

import { AgentAvatar } from '../components/AgentAvatar';

jest.mock('@/assets/avatars/deepseek.webp', () => 73);
jest.mock('@cherrystudio/ui/components', () => ({ IdentityAvatar: () => null }));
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
