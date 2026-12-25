import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { formatForLocale } from '@/frontend/i18n/format';

import { DesktopCardPreview } from '..';

jest.mock('@cherrystudio/ui/components', () => ({
  Typography: { Body: 'Body', Description: 'Description', Heading: 'Heading' },
  InteractionCard: { Inline: 'Inline' },
  ValueRow: 'ValueRow',
}));
jest.mock('@cherrystudio/ui/layout', () => ({ ContentStack: 'Stack', AdaptiveGrid: 'Grid' }));

const format = formatForLocale('tr-TR');
const card = {
  elements: [
    { id: 'root', type: 'Card', props: { title: 'Trip' }, children: ['city', 'note'] },
    { id: 'city', type: 'Input', props: { name: 'city', label: 'City', defaultValue: 'Paris' } },
    { id: 'note', type: 'Text', props: { text: 'Weekend' } },
  ],
};

function renderPreview(name: string, input: unknown) {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<DesktopCardPreview name={name} input={input} format={format} />);
  });
  return tree;
}

test.each([
  { name: 'team_tool', input: card },
  { name: 'render_ui', input: undefined },
  { name: 'render_ui', input: { elements: [] } },
  { name: 'mcp__other__render_ui', input: card },
])('skips unrecognized tools or unreadable payloads for $name (#$#)', ({ name, input }) => {
  const tree = renderPreview(name, input);
  expect(tree.toJSON()).toBeNull();
  act(() => tree.unmount());
});

test('the compatibility reader renders field defaults without mounting an editor', () => {
  const tree = renderPreview('render_ui', card);
  expect(tree.root.findByType('ValueRow').props.value).toBe('Paris');
  expect(tree.root.findAllByType('Input')).toHaveLength(0);
  expect(tree.root.findAllByType('Button')).toHaveLength(0);
  act(() => tree.unmount());
});

test('progress keeps fractional values and follows the app language', () => {
  const progress = {
    elements: [
      { id: 'root', type: 'Card', props: { title: 'Trip' }, children: ['done'] },
      { id: 'done', type: 'Progress', props: { label: 'Done', value: 12.5 } },
    ],
  };
  const tree = renderPreview('render_ui', progress);
  expect(tree.root.findByType('Body').props.children).toBe('Done · %12,5');
  act(() => tree.unmount());
});
