import { resolveModelAssetIcon } from '@cherrystudio/ui/icons/models';
import { PROVIDER_ICONS, resolveProviderAssetIcon } from '@cherrystudio/ui/icons/providers';

import {
  getCloudProviderIconSource,
  providerArtwork,
  resolveModelIconSources,
  resolveProviderBrandIcon,
} from '../modelIcons';

describe('model icon identity', () => {
  test.each([
    ['deepseek-chat', 'deepseek'],
    ['deepseek-reasoner', 'deepseek'],
    ['gemini-router/DeepSeek-V4-Flash:free', 'deepseek'],
    ['gpt-gateway/deepseek-ai/DeepSeek-V4-Pro:cloud', 'deepseek'],
    ['deepseek-proxy/kimi-k2', 'kimi'],
    ['bytedance-seed/hy-2.0', 'hunyuan'],
    ['accounts/fireworks/models/gpt-5p4-mini', 'gpt-5-4-mini'],
    ['vendor/sora:cloud', 'sora'],
    ['doubao-seed-2.0-pro', 'doubao'],
  ])('uses the model brand for %s', (modelId, iconKey) => {
    const expected = resolveModelAssetIcon(iconKey);
    const { iconSource, modelIconSource } = resolveModelIconSources(modelId, 'openrouter');

    expect(expected).toBeDefined();
    expect(iconSource).toBe(expected);
    expect(modelIconSource).toBe(expected);
  });

  test('infers the provider from the base model before falling back to its host', () => {
    const inferred = resolveModelIconSources('deepseek-proxy/o3-mini', 'openrouter');
    const fallback = resolveModelIconSources('deepseek-proxy/custom-model', 'azure-openai');

    expect(inferred.iconSource).toBe(resolveProviderAssetIcon('openai'));
    expect(inferred.modelIconSource).toBeUndefined();
    expect(inferred.isProviderFallback).toBe(false);
    expect(fallback.iconSource).toBe(resolveProviderAssetIcon('azureai'));
    expect(fallback.modelIconSource).toBeUndefined();
    expect(fallback.isProviderFallback).toBe(true);
  });

  test('keeps unknown models without a provider on the initial fallback', () => {
    expect(resolveModelIconSources('deepseek-proxy/custom-model')).toEqual({
      iconSource: undefined,
      isProviderFallback: true,
      modelIconSource: undefined,
    });
  });

  test('uses the app logo for cherryai-subscription provider and reserves cherry mark for auto model', () => {
    const cherryIcon = resolveProviderAssetIcon('cherry');
    const cloudProviderIcon = getCloudProviderIconSource();
    expect(cherryIcon).toBeDefined();
    expect(cloudProviderIcon).toBeDefined();
    expect(providerArtwork(cloudProviderIcon!)).toBe(cloudProviderIcon);
    expect(resolveProviderAssetIcon('cherryai-subscription')).toBe(cherryIcon);
    expect(resolveProviderBrandIcon(null, undefined, 'cherryai-subscription')).toBe(
      cloudProviderIcon,
    );

    const autoModel = resolveModelIconSources('auto', 'cherryai-subscription');
    expect(autoModel.iconSource).toBe(cherryIcon);
    expect(autoModel.isProviderFallback).toBe(false);
    expect(autoModel.modelIconSource).toBe(cherryIcon);

    const unknownCloudModel = resolveModelIconSources(
      'custom-cloud-model',
      'cherryai-subscription',
    );
    expect(unknownCloudModel.iconSource).toBe(cloudProviderIcon);
    expect(unknownCloudModel.isProviderFallback).toBe(true);
    expect(unknownCloudModel.modelIconSource).toBeUndefined();

    const makerModel = resolveModelIconSources('deepseek-chat', 'cherryai-subscription');
    expect(makerModel.iconSource).toBe(resolveModelAssetIcon('deepseek'));
    expect(makerModel.isProviderFallback).toBe(false);
  });

  test('resolves explicit logoKey verbatim without alias remapping while keeping default fallback aliased', () => {
    expect(resolveProviderBrandIcon('icon:doubao', 'volcengine', 'custom-1')).toBe(
      PROVIDER_ICONS.doubao,
    );
    expect(resolveProviderBrandIcon('icon:cherry', 'openai', 'custom-1')).toBe(
      PROVIDER_ICONS.cherry,
    );
    expect(resolveProviderBrandIcon(null, 'doubao', 'custom-1')).toBe(
      resolveProviderAssetIcon('volcengine'),
    );

    const modelFallback = resolveModelIconSources(
      'custom/unknown-model',
      'custom-1',
      'model',
      'icon:doubao',
    );
    expect(modelFallback.iconSource).toBe(PROVIDER_ICONS.doubao);
    expect(modelFallback.isProviderFallback).toBe(true);
  });
});
