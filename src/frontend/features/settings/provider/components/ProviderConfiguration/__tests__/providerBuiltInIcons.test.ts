import { PROVIDER_ICONS } from '@cherrystudio/ui/icons/providers';

import type { ProviderCatalogEntry } from '@/shared/contracts/providers';

import {
  buildProviderBuiltInIconSections,
  formatBuiltInIconLabel,
} from '../utils/providerBuiltInIcons';

const mockSampleIconGetter = jest.fn();

jest.mock('@cherrystudio/ui/icons/providers', () => {
  const actual = jest.requireActual('@cherrystudio/ui/icons/providers');
  const wrapped = {};
  for (const key of Object.keys(actual.PROVIDER_ICONS)) {
    Object.defineProperty(wrapped, key, {
      enumerable: true,
      get: () => {
        if (key === 'deepseek') {
          mockSampleIconGetter();
        }
        return actual.PROVIDER_ICONS[key];
      },
    });
  }
  return { ...actual, PROVIDER_ICONS: wrapped };
});

jest.mock('@/frontend/components/Avatar', () => ({
  BrandAvatar: 'BrandAvatar',
  BrandAvatarIcon: 'BrandAvatarIcon',
}));

describe('formatBuiltInIconLabel', () => {
  it('formats hyphenated and underscore icon ids into readable labels', () => {
    expect(formatBuiltInIconLabel('openai-response')).toBe('Openai Response');
    expect(formatBuiltInIconLabel('azure_openai')).toBe('Azure Openai');
    expect(formatBuiltInIconLabel('ai')).toBe('AI');
  });
});

describe('buildProviderBuiltInIconSections', () => {
  const catalogEntries: ProviderCatalogEntry[] = [
    { id: 'anthropic', isEnabled: true, isInstalled: true, isRecommended: true, name: 'Anthropic' },
    { id: 'openai', isEnabled: true, isInstalled: false, isRecommended: true, name: 'OpenAI' },
    {
      id: 'missing-brand',
      isEnabled: true,
      isInstalled: false,
      isRecommended: true,
      name: 'Missing',
    },
    { id: 'deepseek', isEnabled: true, isInstalled: false, isRecommended: false, name: 'DeepSeek' },
  ];

  it('builds a recommended section preserving catalog order and an alphabetical all section lazily', () => {
    mockSampleIconGetter.mockClear();

    const sections = buildProviderBuiltInIconSections({
      allTitle: 'All',
      catalogEntries,
      recommendedTitle: 'Popular',
    });

    expect(mockSampleIconGetter).not.toHaveBeenCalled();
    expect(sections.map((section) => section.id)).toEqual(['recommended', 'all']);
    expect(sections[0]).toMatchObject({ id: 'recommended', title: 'Popular' });
    expect(sections[0].items.map((item) => item.value)).toEqual(['anthropic', 'openai']);
    expect(sections[0].items.map((item) => item.label)).toEqual(['Anthropic', 'OpenAI']);

    const allSection = sections[1];
    expect(allSection).toMatchObject({ id: 'all', title: 'All' });
    expect(allSection.items).toHaveLength(Object.keys(PROVIDER_ICONS).length);
    expect(allSection.items.find((item) => item.value === 'cherry')).toMatchObject({
      label: 'Cherry',
      value: 'cherry',
    });

    const deepseekItem = allSection.items.find((item) => item.value === 'deepseek')!;
    expect(deepseekItem.label).toBe('DeepSeek');
    expect(deepseekItem.keywords).toBeUndefined();

    deepseekItem.renderIcon({ selected: false, size: 44 });
    expect(mockSampleIconGetter).toHaveBeenCalledTimes(1);

    const sortedLabels = allSection.items.map((item) => item.label ?? item.value);
    const expectedSortedLabels = [...sortedLabels].sort((a, b) => a.localeCompare(b));
    expect(sortedLabels).toEqual(expectedSortedLabels);
  });

  it('omits the recommended section when no catalog entries are recommended with bundled icons', () => {
    const sections = buildProviderBuiltInIconSections({
      allTitle: 'All',
      catalogEntries: [],
      recommendedTitle: 'Popular',
    });

    expect(sections).toHaveLength(1);
    expect(sections[0].id).toBe('all');
    expect(sections[0].items).toHaveLength(Object.keys(PROVIDER_ICONS).length);
  });
});
