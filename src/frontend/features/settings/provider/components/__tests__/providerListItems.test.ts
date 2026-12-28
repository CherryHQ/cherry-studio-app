import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import type { ProviderCatalogEntry } from '@/shared/contracts/providers';
import type { Provider } from '@/shared/data/types/provider';

import { buildProviderListModel } from '../providerListItems';

function makeProvider(overrides: Partial<Provider> & Pick<Provider, 'id' | 'name'>): Provider {
  return {
    isEnabled: false,
    ...overrides,
  } as Provider;
}

function makeCatalogEntry(
  overrides: Partial<ProviderCatalogEntry> & Pick<ProviderCatalogEntry, 'id' | 'name'>,
): ProviderCatalogEntry {
  return {
    isEnabled: false,
    isInstalled: false,
    isRecommended: false,
    ...overrides,
  };
}

const defaultTitles = {
  disabledTitle: (count: number) => `Disabled (${count})`,
  enabledTitle: (count: number) => `Enabled (${count})`,
};

describe('buildProviderListModel', () => {
  it('merges enabled providers, saved disabled providers, and un-imported catalog presets into one continuous list', () => {
    const savedProviders = [
      makeProvider({ id: CLOUD_PROVIDER_ID, name: 'CherryAI', isEnabled: true }),
      makeProvider({ id: 'openai', name: 'OpenAI', isEnabled: true }),
      makeProvider({ id: 'deepseek', name: 'DeepSeek', isEnabled: false }),
      makeProvider({ id: 'custom-1', name: 'My Custom', isEnabled: false }),
    ];
    const catalogEntries = [
      makeCatalogEntry({ id: 'openai', name: 'OpenAI', isInstalled: true, isRecommended: true }),
      makeCatalogEntry({
        id: 'deepseek',
        name: 'DeepSeek',
        // Simulate stale catalog cache right after import before refetch finishes.
        isInstalled: false,
        isRecommended: true,
      }),
      makeCatalogEntry({ id: 'mistral', name: 'Mistral', isInstalled: false }),
      makeCatalogEntry({
        id: 'anthropic',
        name: 'Anthropic',
        isInstalled: false,
        isRecommended: true,
      }),
    ];

    const model = buildProviderListModel({
      ...defaultTitles,
      canEditProviders: true,
      catalogEntries,
      isEnterprise: false,
      keywords: [],
      pendingProviderStates: new Map(),
      savedProviders,
    });

    expect(model.enabledMovableIds).toEqual(['openai']);
    expect(model.disabledMovableIds).toEqual(['deepseek', 'custom-1']);

    expect(
      model.providerItems.map((item) => ({
        id: item.id,
        kind: item.kind,
        isFirst: item.isFirst,
        isLast: item.kind === 'header' ? undefined : item.isLast,
        title: item.kind === 'header' ? item.title : undefined,
      })),
    ).toEqual([
      { id: 'enabled', kind: 'header', isFirst: true, title: 'Enabled (2)' },
      { id: CLOUD_PROVIDER_ID, kind: 'provider', isFirst: true, isLast: false },
      { id: 'openai', kind: 'provider', isFirst: false, isLast: true },
      { id: 'disabled', kind: 'header', isFirst: false, title: 'Disabled (4)' },
      { id: 'deepseek', kind: 'provider', isFirst: true, isLast: false },
      { id: 'custom-1', kind: 'provider', isFirst: false, isLast: false },
      { id: 'anthropic', kind: 'catalog', isFirst: false, isLast: false },
      { id: 'mistral', kind: 'catalog', isFirst: false, isLast: true },
    ]);
  });

  it('rounds top corners on the first catalog entry when there are no saved disabled providers', () => {
    const model = buildProviderListModel({
      ...defaultTitles,
      canEditProviders: true,
      catalogEntries: [
        makeCatalogEntry({ id: 'anthropic', name: 'Anthropic', isRecommended: true }),
        makeCatalogEntry({ id: 'mistral', name: 'Mistral' }),
      ],
      isEnterprise: false,
      keywords: [],
      pendingProviderStates: new Map(),
      savedProviders: [makeProvider({ id: 'openai', name: 'OpenAI', isEnabled: true })],
    });

    const catalogItems = model.providerItems.filter((item) => item.kind === 'catalog');
    expect(catalogItems).toMatchObject([
      { id: 'anthropic', isFirst: true, isLast: false },
      { id: 'mistral', isFirst: false, isLast: true },
    ]);
  });

  it('filters both saved providers and un-imported catalog entries when searching', () => {
    const model = buildProviderListModel({
      ...defaultTitles,
      canEditProviders: true,
      catalogEntries: [
        makeCatalogEntry({
          id: 'anthropic',
          name: 'Anthropic',
          description: 'Claude models',
          isRecommended: true,
        }),
        makeCatalogEntry({ id: 'mistral', name: 'Mistral' }),
      ],
      isEnterprise: false,
      keywords: ['claude'],
      pendingProviderStates: new Map(),
      savedProviders: [
        makeProvider({ id: 'openai', name: 'OpenAI', isEnabled: true }),
        makeProvider({ id: 'my-claude', name: 'Claude Proxy', isEnabled: false }),
      ],
    });

    expect(model.providerItems.map((item) => `${item.kind}:${item.id}`)).toEqual([
      'header:disabled',
      'provider:my-claude',
      'catalog:anthropic',
    ]);
  });

  it('hides CherryAI and un-imported catalog entries for enterprise profiles and closes the locked group', () => {
    const model = buildProviderListModel({
      ...defaultTitles,
      canEditProviders: false,
      catalogEntries: [
        makeCatalogEntry({ id: 'anthropic', name: 'Anthropic', isRecommended: true }),
      ],
      isEnterprise: true,
      keywords: [],
      pendingProviderStates: new Map(),
      savedProviders: [
        makeProvider({ id: CLOUD_PROVIDER_ID, name: 'CherryAI', isEnabled: true }),
        makeProvider({ id: 'openai', name: 'OpenAI', isEnabled: true }),
        makeProvider({ id: 'deepseek', name: 'DeepSeek', isEnabled: false }),
      ],
    });

    expect(model.providerItems.some((item) => item.kind === 'catalog')).toBe(false);
    expect(model.providerItems.some((item) => item.id === CLOUD_PROVIDER_ID)).toBe(false);
    expect(model.providerItems.at(-1)).toMatchObject({
      id: 'deepseek',
      kind: 'provider',
      endsList: true,
    });
  });
});
