import { createUniqueModelId } from '@/shared/data/types/model';
import {
  DEFAULT_API_FEATURES,
  DEFAULT_PROVIDER_SETTINGS,
  type Provider,
} from '@/shared/data/types/provider';

import type { LocalModelPickerGroup } from '../modelPickerCloudOffers';
import type { ModelPickerModelItem } from '../modelPickerData';
import { buildModelPickerFastScrollNavigation } from '../modelPickerFastScroll';
import { buildModelPickerListItems } from '../modelPickerListItems';
import {
  buildRecentModelPickerGroup,
  clearRecentModelIds,
  getRecentModelIds,
  MAX_RECENT_MODEL_COUNT,
  recordRecentModelSelection,
} from '../recentModels';

const provider: Provider = {
  apiFeatures: DEFAULT_API_FEATURES,
  apiKeys: [],
  authType: 'api-key',
  id: 'openai',
  isEnabled: true,
  name: 'OpenAI',
  settings: DEFAULT_PROVIDER_SETTINGS,
};

function makeItem(modelId: string): ModelPickerModelItem {
  const id = createUniqueModelId(provider.id, modelId);
  return {
    key: `${id}:provider`,
    modelId: id,
    model: {
      capabilities: [],
      id,
      isDeprecated: false,
      isEnabled: true,
      isHidden: false,
      modelId,
      name: modelId,
      providerId: provider.id,
      supportsStreaming: true,
    },
    provider,
  };
}

describe('recentModels', () => {
  beforeEach(() => {
    clearRecentModelIds();
  });

  afterEach(() => {
    clearRecentModelIds();
  });

  test('maintains a deduplicated MRU list capped at MAX_RECENT_MODEL_COUNT and retains previous choice', () => {
    recordRecentModelSelection('openai::claude', 'openai::deepseek');
    expect(getRecentModelIds()).toEqual(['openai::claude', 'openai::deepseek']);

    recordRecentModelSelection('openai::gpt-4o', 'openai::claude');
    recordRecentModelSelection('openai::gemini', 'openai::gpt-4o');
    recordRecentModelSelection('openai::qwen', 'openai::gemini');
    expect(getRecentModelIds()).toHaveLength(MAX_RECENT_MODEL_COUNT);
    expect(getRecentModelIds()).toEqual([
      'openai::qwen',
      'openai::gemini',
      'openai::gpt-4o',
      'openai::claude',
    ]);

    // Selecting an existing recent model moves it to the front without duplicating it.
    recordRecentModelSelection('openai::gpt-4o');
    expect(getRecentModelIds()).toEqual([
      'openai::gpt-4o',
      'openai::qwen',
      'openai::gemini',
      'openai::claude',
    ]);
  });

  test('resolves only currently selectable models into a Recent group excluded from fast scroll', () => {
    const groups: LocalModelPickerGroup[] = [
      {
        items: [makeItem('gpt-4o'), makeItem('claude-sonnet')],
        key: 'provider:openai',
        provider,
        title: provider.name,
      },
    ];

    const recent = buildRecentModelPickerGroup(
      groups,
      ['openai::missing', 'openai::claude-sonnet', 'openai::gpt-4o'],
      'Recent',
    );

    expect(recent).not.toBeNull();
    expect(recent?.excludeFromFastScroll).toBe(true);
    expect(recent?.items.map((item) => item.key)).toEqual([
      'openai::claude-sonnet:recent',
      'openai::gpt-4o:recent',
    ]);

    const listItems = buildModelPickerListItems(
      [recent!, ...groups].map((group) => ({
        ...group,
        items: group.items.map((item) => ({ key: item.key, name: item.model.name })),
      })),
    );
    const fastScroll = buildModelPickerFastScrollNavigation(listItems);
    expect(fastScroll.anchors).toHaveLength(1);
    expect(fastScroll.anchors[0]?.label).toBe('OpenAI');
    expect(fastScroll.modelCount).toBe(2);
  });
});
