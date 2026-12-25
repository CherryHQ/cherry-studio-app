import { formatForLocale } from '@/frontend/i18n/format';

import { desktopCardText } from '../desktopCardText';

const format = formatForLocale('tr-TR');
const card = {
  elements: [
    {
      id: 'root',
      type: 'Card',
      props: { title: 'Trip' },
      children: ['city', 'note', 'button', 'photo'],
    },
    { id: 'note', type: 'Text', props: { text: 'Weekend' } },
    { id: 'city', type: 'Input', props: { name: 'city', label: 'City', defaultValue: 'Paris' } },
    { id: 'button', type: 'Button', props: { label: 'Send', message: 'Book {city}' } },
    { id: 'photo', type: 'Image', props: { src: 'https://example.com/image.jpg', alt: 'Photo' } },
  ],
};

test.each([
  { name: 'team_tool', input: card },
  { name: 'render_ui', input: undefined },
  { name: 'render_ui', input: { elements: [] } },
  { name: 'render_ui', input: { elements: [card.elements[0]] } },
  { name: 'mcp__other__render_ui', input: card },
])('leaves only raw details for $name (#$#)', ({ name, input }) => {
  expect(desktopCardText(name, input, format)).toBeUndefined();
});

test('reads field defaults in display order and excludes actions and media', () => {
  expect(desktopCardText('render_ui', card, format)).toBe('Trip\nCity · Paris\nWeekend');
});

test('progress keeps fractional values and follows the app language', () => {
  const input = {
    elements: [{ id: 'done', type: 'Progress', props: { label: 'Done', value: 12.5 } }],
  };
  expect(desktopCardText('render_ui', input, format)).toBe('Done · %12,5');
});
