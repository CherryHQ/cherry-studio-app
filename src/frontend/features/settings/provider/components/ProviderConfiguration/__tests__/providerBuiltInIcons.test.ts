import { PROVIDER_ICONS } from '@cherrystudio/ui/icons/providers';

import type { ProviderCatalogEntry } from '@/shared/contracts/providers';

jest.mock('@/frontend/components/Avatar', () => ({
  BrandAvatar: 'BrandAvatar',
  BrandAvatarIcon: 'BrandAvatarIcon',
}));

import {
  buildProviderBuiltInIconSections,
  formatBuiltInIconLabel,
} from '../utils/providerBuiltInIcons';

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

  it('builds a recommended section preserving catalog order and an alphabetical all section', () => {
    const sections = buildProviderBuiltInIconSections({
      allTitle: 'All',
      catalogEntries,
      recommendedTitle: 'Popular',
    });

    expect(sections.map((section) => section.id)).toEqual(['recommended', 'all']);
    expect(sections[0]).toMatchObject({ id: 'recommended', title: 'Popular' });
    expect(sections[0].items.map((item) => item.value)).toEqual(['anthropic', 'openai']);
    expect(sections[0].items.map((item) => item.label)).toEqual(['Anthropic', 'OpenAI']);

    const allSection = sections[1];
    expect(allSection).toMatchObject({ id: 'all', title: 'All' });
    expect(allSection.items).toHaveLength(Object.keys(PROVIDER_ICONS).length);

    const deepseekItem = allSection.items.find((item) => item.value === 'deepseek');
    expect(deepseekItem?.label).toBe('DeepSeek');
    expect(deepseekItem?.keywords).toBeUndefined();

    const aiStudioItem = allSection.items.find((item) => item.value === 'ai-studio');
    expect(aiStudioItem?.label).toBe('AI Studio');
    expect(aiStudioItem?.keywords).toContain('ai-studio');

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
