import type { TFunction } from 'i18next';

import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  CloudModelSchema,
  type CloudState,
  parseCloudAutoModelPolicy,
} from '@/shared/contracts/cloud';
import { createUniqueModelId } from '@/shared/data/types/model';

import {
  getCloudModelDisplayName,
  isCloudAutoModel,
  localizeAgentAutoModelName,
  localizeAutoModelName,
  localizeCloudAutoState,
} from '../modelDisplayName';

const t = ((key: string) => (key === 'cloud.autoModel.name' ? 'Default' : key)) as TFunction;

describe('modelDisplayName', () => {
  const cloudAutoId = createUniqueModelId(CLOUD_PROVIDER_ID, CLOUD_AUTO_MODEL_ID);

  test('identifies only the Cherry Cloud auto model', () => {
    expect(isCloudAutoModel({ id: cloudAutoId })).toBe(true);
    expect(isCloudAutoModel({ providerId: CLOUD_PROVIDER_ID, modelId: CLOUD_AUTO_MODEL_ID })).toBe(
      true,
    );
    expect(isCloudAutoModel({ providerId: CLOUD_PROVIDER_ID, modelId: 'gpt-5' })).toBe(false);
    expect(isCloudAutoModel({ providerId: 'openai', modelId: CLOUD_AUTO_MODEL_ID })).toBe(false);
    expect(isCloudAutoModel({ id: createUniqueModelId('openai', CLOUD_AUTO_MODEL_ID) })).toBe(
      false,
    );
  });

  test('localizes the Cherry Cloud auto model name and preserves references otherwise', () => {
    const autoModel = {
      id: cloudAutoId,
      providerId: CLOUD_PROVIDER_ID,
      modelId: CLOUD_AUTO_MODEL_ID,
      name: 'Auto',
    };
    const localized = localizeAutoModelName(autoModel, 'Default');
    expect(localized.name).toBe('Default');
    expect(localizeAutoModelName(localized, 'Default')).toBe(localized);

    const cloudOther = {
      id: createUniqueModelId(CLOUD_PROVIDER_ID, 'gpt-5'),
      providerId: CLOUD_PROVIDER_ID,
      modelId: 'gpt-5',
      name: 'GPT-5',
    };
    expect(localizeAutoModelName(cloudOther, 'Default')).toBe(cloudOther);

    const openaiAuto = {
      id: createUniqueModelId('openai', CLOUD_AUTO_MODEL_ID),
      providerId: 'openai',
      modelId: CLOUD_AUTO_MODEL_ID,
      name: 'OpenAI Auto',
    };
    expect(localizeAutoModelName(openaiAuto, 'Default')).toBe(openaiAuto);
  });

  test('localizes autoPolicy and auto catalog entry inside CloudState while preserving unchanged references', () => {
    const autoPolicy = parseCloudAutoModelPolicy({
      schema_version: 1,
      enabled: true,
      router_mode: 'policy',
      scope: 'plan',
      auto_model: {
        id: CLOUD_AUTO_MODEL_ID,
        display_name: '默认',
        is_default: true,
        is_free: true,
        capabilities: ['function-call'],
        available_features: ['agent', 'chat'],
        context_window: 128_000,
        max_output_tokens: 8_192,
      },
      default_profile: 'agent',
      session_stickiness: { mode: 'none', reset_on_policy_revision_change: false },
      fallback: { max_attempts: 1, retry_on_errors: [], only_before_first_token: true },
      profiles: {
        agent: {
          candidates: [],
          fallback_model_ids: ['cand-1'],
        },
      },
    });
    const rawState: CloudState = {
      phase: 'ready',
      isRefreshing: false,
      account: null,
      plans: null,
      autoPolicy,
      models: [
        CloudModelSchema.parse({ id: CLOUD_AUTO_MODEL_ID, display_name: 'Auto' }),
        CloudModelSchema.parse({ id: 'gpt-5', display_name: 'GPT-5' }),
      ],
    };

    const localized = localizeCloudAutoState(rawState, 'Default');
    expect(localized.autoPolicy?.enabled && localized.autoPolicy.auto_model.display_name).toBe(
      'Default',
    );
    expect(localized.models[0]?.display_name).toBe('Default');
    expect(localized.models[1]?.display_name).toBe('GPT-5');
    expect(localizeCloudAutoState(localized, 'Default')).toBe(localized);
  });

  test('localizes agent modelName only for Cherry Cloud auto and preserves references otherwise', () => {
    const autoAgent = { model: cloudAutoId, modelName: 'Auto' };
    const localized = localizeAgentAutoModelName(autoAgent, 'Default');
    expect(localized.modelName).toBe('Default');
    expect(localizeAgentAutoModelName(localized, 'Default')).toBe(localized);

    const otherAgent = { model: 'openai::gpt-4o', modelName: 'GPT-4o' };
    expect(localizeAgentAutoModelName(otherAgent, 'Default')).toBe(otherAgent);
  });

  test('localizes Cherry Cloud catalog entries for auto and falls back to id otherwise', () => {
    expect(getCloudModelDisplayName({ id: CLOUD_AUTO_MODEL_ID, display_name: '默认' }, t)).toBe(
      'Default',
    );
    expect(getCloudModelDisplayName({ id: 'gpt-5', display_name: 'GPT-5' }, t)).toBe('GPT-5');
    expect(getCloudModelDisplayName({ id: 'gpt-5', display_name: '' }, t)).toBe('gpt-5');
  });
});
