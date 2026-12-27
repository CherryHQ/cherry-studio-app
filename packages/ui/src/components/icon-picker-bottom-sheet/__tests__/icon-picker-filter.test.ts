import {
  buildIconPickerGridRows,
  DEFAULT_ICON_PICKER_COLUMNS,
  resolveIconPickerColumns,
} from '../../../utils/icon-grid';
import type { IconPickerItem, IconPickerSection } from '../icon-picker-bottom-sheet.types';
import { filterIconPickerSections, normalizeIconPickerSections } from '../icon-picker-filter';

function makeItem(value: string, label = value, keywords?: string[]): IconPickerItem {
  return {
    keywords,
    label,
    renderIcon: () => null,
    value,
  };
}

describe('icon-picker-filter', () => {
  test('normalizes flat items or pre-grouped sections and drops empty sections', () => {
    const flat = [makeItem('a'), makeItem('b')];
    expect(normalizeIconPickerSections(flat, undefined)).toEqual([{ id: 'default', items: flat }]);

    const sections: IconPickerSection[] = [
      { id: 'empty', items: [], title: 'Empty' },
      { id: 'fav', items: [makeItem('a')], title: 'Favorites' },
    ];
    expect(normalizeIconPickerSections(flat, sections)).toEqual([sections[1]]);
    expect(normalizeIconPickerSections(undefined, undefined)).toEqual([]);
  });

  test('filters across label, value, and keywords using all whitespace-separated tokens', () => {
    const sections: IconPickerSection[] = [
      {
        id: 'recommended',
        items: [
          makeItem('openai', 'OpenAI', ['gpt', 'chatgpt']),
          makeItem('anthropic', 'Anthropic', ['claude']),
        ],
        title: 'Recommended',
      },
      {
        id: 'all',
        items: [makeItem('zhipu', '智谱 AI', ['glm', 'chatglm'])],
        title: 'All',
      },
    ];

    expect(filterIconPickerSections(sections, '  ')).toBe(sections);
    expect(filterIconPickerSections(sections, 'gpt openai')).toEqual([
      {
        id: 'recommended',
        items: [sections[0].items[0]],
        title: 'Recommended',
      },
    ]);
    expect(filterIconPickerSections(sections, 'glm')).toEqual([
      {
        id: 'all',
        items: [sections[1].items[0]],
        title: 'All',
      },
    ]);
    expect(filterIconPickerSections(sections, 'missing')).toEqual([]);
  });

  test('computes responsive column count clamped to at least 3', () => {
    expect(resolveIconPickerColumns(0)).toBe(DEFAULT_ICON_PICKER_COLUMNS);
    expect(resolveIconPickerColumns(160)).toBe(3);
    expect(resolveIconPickerColumns(361)).toBe(5);
    expect(resolveIconPickerColumns(688)).toBe(9);
    expect(resolveIconPickerColumns(369, 48, 0)).toBe(7);
    expect(resolveIconPickerColumns(384, 48, 0)).toBe(8);
  });

  test('chunks sections into header and fixed-column row entries', () => {
    const sections: IconPickerSection[] = [
      {
        id: 'rec',
        items: [makeItem('a'), makeItem('b'), makeItem('c'), makeItem('d')],
        title: 'Recommended',
      },
      {
        id: 'plain',
        items: [makeItem('e')],
      },
    ];

    const rows = buildIconPickerGridRows(sections, 3);
    expect(rows.map((row) => row.sectionId)).toEqual(['rec', 'rec', 'rec', 'plain']);
    expect(rows.map((row) => row.id)).toEqual([
      'header:rec',
      'row:rec:0',
      'row:rec:3',
      'row:plain:0',
    ]);
    expect(rows[1]).toMatchObject({
      kind: 'row',
      items: [sections[0].items[0], sections[0].items[1], sections[0].items[2]],
    });
    expect(rows[2]).toMatchObject({ kind: 'row', items: [sections[0].items[3]] });
  });
});
