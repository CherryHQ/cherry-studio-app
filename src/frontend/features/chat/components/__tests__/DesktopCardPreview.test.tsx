import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { desktopCardPreview } from '../DesktopCardPreview';

jest.mock('@cherrystudio/ui/components', () => ({
  Typography: { Body: 'Body', Description: 'Description', Heading: 'Heading' },
  InteractionCard: { Inline: 'Inline' },
  ValueRow: 'ValueRow',
}));
jest.mock('@cherrystudio/ui/layout', () => ({ ContentStack: 'Stack', AdaptiveGrid: 'Grid' }));

const card = {
  elements: [
    { id: 'root', type: 'Card', props: { title: 'Trip' }, children: ['city', 'note'] },
    { id: 'city', type: 'Input', props: { name: 'city', label: 'City', defaultValue: 'Paris' } },
    { id: 'note', type: 'Text', props: { text: 'Weekend' } },
  ],
};

test('only a recognized wire name and a readable payload produce a preview', () => {
  expect(desktopCardPreview('team_tool', card)).toBeNull();
  expect(desktopCardPreview('render_ui', undefined)).toBeNull();
  expect(desktopCardPreview('render_ui', { elements: [] })).toBeNull();
  expect(desktopCardPreview('mcp__other__render_ui', card)).toBeNull();
});

test('the compatibility reader renders field defaults without mounting an editor', () => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<>{desktopCardPreview('render_ui', card)}</>);
  });
  expect(tree.root.findByType('ValueRow').props.value).toBe('Paris');
  expect(tree.root.findAllByType('Input')).toHaveLength(0);
  expect(tree.root.findAllByType('Button')).toHaveLength(0);
  act(() => tree.unmount());
});
