import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { formatForLocale } from '@/frontend/i18n/format';

import { desktopCardPreview } from '../DesktopCardPreview';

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

test('only a recognized wire name and a readable payload produce a preview', () => {
  expect(desktopCardPreview('team_tool', card, format)).toBeNull();
  expect(desktopCardPreview('render_ui', undefined, format)).toBeNull();
  expect(desktopCardPreview('render_ui', { elements: [] }, format)).toBeNull();
  expect(desktopCardPreview('mcp__other__render_ui', card, format)).toBeNull();
});

test('the compatibility reader renders field defaults without mounting an editor', () => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<>{desktopCardPreview('render_ui', card, format)}</>);
  });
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
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<>{desktopCardPreview('render_ui', progress, format)}</>);
  });
  expect(tree.root.findByType('Body').props.children).toBe('Done · %12,5');
  act(() => tree.unmount());
});
