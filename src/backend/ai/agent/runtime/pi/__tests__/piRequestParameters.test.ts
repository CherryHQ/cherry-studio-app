import {
  REASONING_FORMAT_PROFILES,
  selectFormatWire,
  type ReasoningWireProfile,
} from '@cherrystudio/provider-registry';
import {
  adjustMaxTokensForThinking,
  clampReasoning,
} from '@earendil-works/pi-ai/api/simple-options';

import type { Model } from '@/shared/data/types/model';

import type { SupportedPiApi } from '../piApiAdapters';
import { applyPiRequestCompatibility } from '../piContextCompatibility';
import {
  applyPiRequestParameters,
  GEMINI_DEFAULT_SAFETY_SETTINGS,
  type PiRequestParameters,
} from '../piRequestParameters';

const model: Model = {
  id: 'provider::model',
  providerId: 'provider',
  modelId: 'model',
  name: 'Model',
  capabilities: [],
  isEnabled: true,
  isHidden: false,
  supportsStreaming: true,
  reasoning: {
    selectableEfforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'auto'],
    thinkingTokenLimits: { min: 1024, max: 8192 },
  },
};

function apply(
  api: SupportedPiApi,
  profile: ReasoningWireProfile,
  selection: PiRequestParameters['selection'],
  payload: Record<string, unknown> = {},
  overrides: Partial<PiRequestParameters> = {},
  maxTokens = 4096,
) {
  return applyPiRequestParameters(
    payload,
    api,
    { model, profile, selection, ...overrides },
    maxTokens,
    0.5,
  );
}

describe('Gemini compatible tool-call replay', () => {
  test.each(['gemini-3-pro', 'google/gemini-4-argon', 'gemini-flash-latest'])(
    'adds a missing signature for %s without overwriting signed calls or other metadata',
    (modelId) => {
      const calls = [
        {
          id: 'missing',
          type: 'function',
          function: { name: 'lookup', arguments: '{}' },
          extra_content: { other: 'keep', google: { metadata: 'keep' } },
        },
        {
          id: 'signed',
          type: 'function',
          function: { name: 'lookup', arguments: '{}' },
          extra_content: { google: { thought_signature: 'original-signature' } },
        },
        { id: 'custom', type: 'custom', custom: { name: 'lookup', input: 'source' } },
      ];
      const payload = {
        messages: [
          { role: 'assistant', tool_calls: calls },
          { role: 'tool', tool_call_id: 'missing', content: 'result' },
        ],
      };
      expect(
        applyPiRequestCompatibility(payload, {
          api: 'openai-completions',
          id: modelId,
          baseUrl: 'https://example.test',
          provider: 'relay',
        }),
      ).toEqual({
        messages: [
          {
            role: 'assistant',
            tool_calls: [
              {
                ...calls[0],
                extra_content: {
                  other: 'keep',
                  google: {
                    metadata: 'keep',
                    thought_signature: 'skip_thought_signature_validator',
                  },
                },
              },
              calls[1],
              calls[2],
            ],
          },
          payload.messages[1],
        ],
      });
      expect(calls[0].extra_content?.google).toEqual({ metadata: 'keep' });
    },
  );

  test.each([
    ['google-generative-ai', 'gemini-3-pro'],
    ['openai-responses', 'gemini-4-argon'],
    ['openai-completions', 'gpt-6.1-terra'],
  ] as const)('does not change %s requests for %s', (api, modelId) => {
    const payload = {
      messages: [{ role: 'assistant', tool_calls: [{ type: 'function', id: 'call' }] }],
    };
    expect(
      applyPiRequestCompatibility(payload, {
        api,
        id: modelId,
        baseUrl: 'https://example.test',
        provider: 'relay',
      }),
    ).toBe(payload);
  });
});

describe('Pi registry request parameters', () => {
  const qwen = { ...model, apiModelId: 'Qwen/Qwen3-32B' };

  test.each(['fireworks', 'custom', 'nvidia'])(
    'keeps the generic Qwen effort contract without guessing a native switch on %s',
    (providerId) => {
      const messages = [{ role: 'user', content: 'Question' }];
      for (const selection of ['off', 'high'] as const) {
        expect(
          apply(
            'openai-completions',
            REASONING_FORMAT_PROFILES['openai-chat'].wire,
            selection,
            { messages },
            { model: qwen, providerId },
          ),
        ).toEqual({
          messages,
          reasoning_effort: selection === 'off' ? 'none' : selection,
          temperature: 0.5,
        });
      }
    },
  );

  test.each(['default', undefined] as const)('keeps Qwen provider defaults for %s', (selection) => {
    const messages = [{ role: 'user', content: 'Question' }];
    expect(
      apply(
        'openai-completions',
        REASONING_FORMAT_PROFILES['openai-chat'].wire,
        selection,
        { messages },
        {
          model: qwen,
          providerId: 'gpustack',
        },
      ),
    ).toEqual({ messages, temperature: 0.5 });
  });

  test.each(['enable_thinking', 'chat_template_kwargs.enable_thinking'] as const)(
    'keeps an explicit Qwen %s wire declaration authoritative',
    (target) => {
      const profile: ReasoningWireProfile = {
        off: {
          operations: [
            {
              target,
              value: { source: 'literal', value: false },
            },
          ],
        },
      };
      expect(apply('openai-completions', profile, 'off', {}, { model: qwen })).toEqual({
        ...(target === 'enable_thinking'
          ? { enable_thinking: false }
          : { chat_template_kwargs: { enable_thinking: false } }),
        temperature: 0.5,
      });
    },
  );

  test('does not add a fallback to an explicit effort-only Qwen contract', () => {
    expect(
      apply(
        'openai-completions',
        {
          off: {
            operations: [
              { target: 'reasoningEffort', value: { source: 'literal', value: 'none' } },
            ],
          },
        },
        'off',
        {},
        { model: qwen },
      ),
    ).toEqual({ reasoning_effort: 'none', temperature: 0.5 });
  });

  test.each(['lmstudio', 'gpustack'])(
    'uses a soft switch for classic Qwen on a preset-backed %s copy without changing history',
    (providerId) => {
      const messages = [
        { role: 'user', content: 'Question' },
        { role: 'assistant', content: 'Answer' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Follow-up' },
            { type: 'image_url', image_url: { url: 'image' } },
          ],
        },
        { role: 'user', content: 'Already selected /think' },
      ];
      const result = apply(
        'openai-completions',
        REASONING_FORMAT_PROFILES['openai-chat'].wire,
        'off',
        { messages },
        {
          model: { ...qwen, providerId: 'copied-provider' },
          providerId,
        },
      );
      expect(result.messages).toEqual([
        { role: 'user', content: 'Question /no_think' },
        messages[1],
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Follow-up /no_think' },
            { type: 'image_url', image_url: { url: 'image' } },
          ],
        },
        messages[3],
      ]);
      expect(messages[0].content).toBe('Question');
      expect((messages[2].content as { text?: string }[])[0].text).toBe('Follow-up');
      expect(result).not.toHaveProperty('enable_thinking');
    },
  );

  test.each(['Qwen3.5-35B-A3B', 'Qwen3.8-Flash-Next', 'Qwen3-Coder-30B', 'Qwen2.5-32B'])(
    'does not add a classic soft switch to %s',
    (apiModelId) => {
      const messages = [{ role: 'user', content: 'Question' }];
      expect(
        apply(
          'openai-completions',
          REASONING_FORMAT_PROFILES['openai-chat'].wire,
          'off',
          { messages },
          {
            model: { ...qwen, apiModelId },
            providerId: 'lmstudio',
          },
        ).messages,
      ).toEqual(messages);
    },
  );

  test.each(['default', undefined] as const)(
    'leaves provider reasoning defaults intact for %s',
    (selection) => {
      const payload = {
        model: 'model',
        reasoning_effort: 'medium',
        reasoning: { effort: 'medium', summary: 'auto' },
        thinking: { type: 'enabled', budget_tokens: 2048 },
        enable_thinking: true,
        chat_template_kwargs: { enable_thinking: true, custom: 'keep' },
        tool_choice: 'none',
      };
      expect(
        apply(
          'openai-completions',
          REASONING_FORMAT_PROFILES['openai-chat'].wire,
          selection,
          payload,
        ),
      ).toEqual({
        model: 'model',
        chat_template_kwargs: { custom: 'keep' },
        tool_choice: 'none',
        temperature: 0.5,
      });
      expect(payload.chat_template_kwargs.enable_thinking).toBe(true);
      expect(payload.reasoning.effort).toBe('medium');
    },
  );

  test.each(['xhigh', 'max'] as const)(
    'preserves the declared %s effort on OpenAI Responses',
    (selection) => {
      const result = apply(
        'openai-responses',
        REASONING_FORMAT_PROFILES['openai-responses'].wire,
        selection,
        {
          reasoning: { effort: 'medium', summary: 'auto' },
          include: ['reasoning.encrypted_content'],
        },
      );
      expect(result.reasoning).toEqual({ effort: selection });
      expect(result.include).toEqual(['reasoning.encrypted_content']);
      expect(result).not.toHaveProperty('reasoningEffort');
      expect(result).not.toHaveProperty('reasoning_effort');
    },
  );

  test.each(['openai-responses', 'azure-openai-responses'] as const)(
    'preserves encrypted reasoning on %s when the provider owns the default',
    (api) => {
      const payload = {
        store: false,
        reasoning: { effort: 'medium', summary: 'auto' },
        include: ['reasoning.encrypted_content'],
      };

      expect(
        apply(api, REASONING_FORMAT_PROFILES['openai-responses'].wire, 'default', payload),
      ).toEqual({ store: false, include: ['reasoning.encrypted_content'], temperature: 0.5 });
    },
  );

  test.each(['openai-responses', 'azure-openai-responses'] as const)(
    'omits include on %s when its only entry requests unsupported reasoning',
    (api) => {
      const payload = {
        reasoning: { effort: 'medium', summary: 'auto' },
        include: ['reasoning.encrypted_content'],
      };

      expect(
        apply(api, REASONING_FORMAT_PROFILES['openai-responses'].wire, 'default', payload, {
          model: { ...model, reasoning: undefined },
        }),
      ).toEqual({ temperature: 0.5 });
      expect(payload.include).toEqual(['reasoning.encrypted_content']);
    },
  );

  test.each(['none', 'off'] as const)(
    'keeps unrelated includes when reasoning is set to %s without a wire field',
    (selection) => {
      const result = apply('openai-responses', {}, selection, {
        include: [
          'file_search_call.results',
          'reasoning.encrypted_content',
          'web_search_call.results',
        ],
      });

      expect(result).toEqual({
        include: ['file_search_call.results', 'web_search_call.results'],
        temperature: 0.5,
      });
    },
  );

  test('keeps the encrypted reasoning include alongside an explicit off wire field', () => {
    const result = apply(
      'openai-responses',
      REASONING_FORMAT_PROFILES['openai-responses'].wire,
      'off',
      {
        include: ['reasoning.encrypted_content'],
      },
    );

    expect(result).toEqual({
      reasoning: { effort: 'none' },
      include: ['reasoning.encrypted_content'],
      temperature: 0.5,
    });
  });

  test('remaps unsupported effort without forcing a fixed reasoning model off', () => {
    const fixedModel = { ...model, reasoning: { selectableEfforts: ['high' as const] } };
    const profile = REASONING_FORMAT_PROFILES['openai-chat'].wire;
    expect(
      apply('openai-completions', profile, 'max', {}, { model: fixedModel }).reasoning_effort,
    ).toBe('high');
    expect(
      apply(
        'openai-completions',
        profile,
        'off',
        { reasoning_effort: 'none' },
        { model: fixedModel },
      ),
    ).not.toHaveProperty('reasoning_effort');
  });

  test('uses the OpenAI Responses reasoning shape for Azure Responses', () => {
    const result = apply(
      'azure-openai-responses',
      REASONING_FORMAT_PROFILES['openai-responses'].wire,
      'high',
      { reasoning_effort: 'low' },
    );
    expect(result.reasoning).toEqual({ effort: 'high' });
    expect(result).not.toHaveProperty('reasoning_effort');
  });

  test('uses a provider-declared switch instead of Pi URL heuristics', () => {
    const profile: ReasoningWireProfile = {
      off: {
        operations: [{ target: 'enable_thinking', value: { source: 'literal', value: false } }],
      },
      auto: {
        operations: [{ target: 'enable_thinking', value: { source: 'literal', value: true } }],
      },
    };
    expect(apply('openai-completions', profile, 'auto', { reasoning_effort: 'high' })).toEqual({
      enable_thinking: true,
      temperature: 0.5,
    });
    expect(apply('openai-completions', profile, 'off')).toEqual({
      enable_thinking: false,
      temperature: 0.5,
    });
    expect(apply('openai-completions', profile, 'default')).not.toHaveProperty('enable_thinking');
  });

  test('uses adaptive Claude effort without retaining a legacy budget or sampling parameter', () => {
    const result = apply('anthropic-messages', REASONING_FORMAT_PROFILES.anthropic.wire, 'xhigh', {
      thinking: { type: 'enabled', budget_tokens: 2048 },
      max_tokens: 8192,
      temperature: 0.5,
      output_config: { format: { type: 'json_schema' } },
    });
    expect(result).toEqual({
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort: 'xhigh', format: { type: 'json_schema' } },
      max_tokens: 4096,
    });
    expect(
      apply('anthropic-messages', REASONING_FORMAT_PROFILES.anthropic.wire, 'auto').thinking,
    ).toEqual({ type: 'adaptive', display: 'summarized' });
  });

  test('keeps always-on adaptive thinking active for the default selection', () => {
    const profile = selectFormatWire(REASONING_FORMAT_PROFILES.anthropic, 'adaptive-always');
    expect(profile.off).toBeUndefined();
    expect(apply('anthropic-messages', profile, 'default', { max_tokens: 8192 })).toEqual({
      thinking: { type: 'adaptive', display: 'summarized' },
      max_tokens: 4096,
    });
    expect(apply('anthropic-messages', profile, 'high').output_config).toEqual({ effort: 'high' });
  });

  test('bounds Claude budget thinking with answer headroom and omits impossible budgets', () => {
    const profile = selectFormatWire(REASONING_FORMAT_PROFILES.anthropic, 'budget');
    expect(apply('anthropic-messages', profile, 'high', { max_tokens: 8192 })).toEqual({
      thinking: { type: 'enabled', budget_tokens: 3072 },
      max_tokens: 4096,
    });
    const tooSmall = apply('anthropic-messages', profile, 'high', { max_tokens: 8192 }, {}, 1536);
    expect(tooSmall).not.toHaveProperty('thinking');
    expect(tooSmall.max_tokens).toBe(1536);
  });

  test('keeps Gemini budget and level dialects separate, preserving native request controls', () => {
    const signal = new AbortController().signal;
    const payload = {
      config: {
        abortSignal: signal,
        thinkingConfig: { thinkingBudget: 1024 },
        toolConfig: { functionCallingConfig: { mode: 'NONE' } },
      },
    };
    const budget = apply(
      'google-generative-ai',
      selectFormatWire(REASONING_FORMAT_PROFILES.gemini, 'budget'),
      'auto',
      payload,
    );
    expect(budget.config).toEqual({
      abortSignal: signal,
      thinkingConfig: { includeThoughts: true, thinkingBudget: -1 },
      toolConfig: { functionCallingConfig: { mode: 'NONE' } },
      temperature: 0.5,
    });
    const level = apply(
      'google-generative-ai',
      REASONING_FORMAT_PROFILES.gemini.wire,
      'high',
      payload,
    );
    expect(level.config).toMatchObject({
      thinkingConfig: { includeThoughts: true, thinkingLevel: 'HIGH' },
    });
    expect(level).not.toHaveProperty('config.thinkingConfig.thinkingBudget');
    expect(
      apply('google-generative-ai', REASONING_FORMAT_PROFILES.gemini.wire, 'default', payload),
    ).not.toHaveProperty('config.thinkingConfig');
    expect(payload.config.thinkingConfig).toEqual({ thinkingBudget: 1024 });
  });

  test('honors unsupported reasoning and sampling metadata', () => {
    const result = apply(
      'openai-completions',
      { disabled: true },
      'high',
      { reasoning_effort: 'high', temperature: 0.5 },
      {
        model: { ...model, parameters: { temperature: { supported: false } } },
      },
    );
    expect(result).toEqual({});
    expect(
      apply(
        'openai-completions',
        { disabled: true },
        'default',
        {},
        {
          model: {
            ...model,
            parameters: { temperature: { supported: true, range: { min: 0, max: 0.3 } } },
          },
        },
      ).temperature,
    ).toBe(0.3);
  });

  test('clamps sampling against catalog ranges and removes explicitly unsupported penalties', () => {
    const parameters: PiRequestParameters = {
      model: {
        ...model,
        parameters: { topP: { supported: true } },
        parameterSupport: {
          temperature: { supported: true, range: { min: 0.2, max: 0.8 } },
          topP: { supported: true, range: { min: 0.1, max: 0.9 } },
          frequencyPenalty: false,
          presencePenalty: false,
          maxTokens: true,
          stopSequences: true,
          systemMessage: true,
        },
      },
      profile: { disabled: true },
      selection: 'default',
    };
    const payload = {
      temperature: 1.5,
      topP: 1,
      top_p: 0,
      frequencyPenalty: 1,
      frequency_penalty: 1,
      presencePenalty: 1,
      presence_penalty: 1,
    };
    expect(applyPiRequestParameters(payload, 'openai-completions', parameters, 4096, 1.5)).toEqual({
      temperature: 0.8,
      topP: 0.9,
      top_p: 0.1,
    });
    expect(
      applyPiRequestParameters(payload, 'openai-completions', parameters, 4096, 0.5),
    ).toMatchObject({ temperature: 0.5 });
    expect(applyPiRequestParameters({}, 'openai-completions', parameters, 4096, 0)).toEqual({
      temperature: 0.2,
    });
  });

  test.each(['claude-sonnet-5-5', 'claude-fable-5', 'claude-mythos-preview[1m]'])(
    'strips all sampling options for %s from an OpenAI-compatible request',
    (modelId) => {
      expect(
        apply(
          'openai-completions',
          { disabled: true },
          'default',
          {
            temperature: 1,
            topP: 0.9,
            top_p: 0.9,
            topK: 5,
            top_k: 5,
            max_tokens: 4096,
          },
          { model: { ...model, modelId } },
        ),
      ).toEqual({ max_tokens: 4096 });
    },
  );

  test.each([
    ['gemini-4-hydrogen', 'google-generative-ai'],
    ['gemini-4-neon', 'google-vertex'],
  ] as const)(
    'strips explicit Gemini 4 sampling, penalties and cache fields for %s',
    (modelId, api) => {
      const sampling = {
        temperature: 1,
        topP: 1,
        top_p: 1,
        topK: 5,
        top_k: 5,
        frequencyPenalty: 1,
        frequency_penalty: 1,
        presencePenalty: 1,
        presence_penalty: 1,
        cachedContent: 'cache',
        cached_content: 'cache',
      };
      const payload = { ...sampling, config: { ...sampling, maxOutputTokens: 256 } };
      expect(
        apply(api, { disabled: true }, 'default', payload, { model: { ...model, modelId } }),
      ).toEqual({ config: { maxOutputTokens: 256 } });
      expect(payload.config.cachedContent).toBe('cache');
    },
  );

  test('strips Gemini 3 sampling and penalties while preserving cached content', () => {
    expect(
      apply(
        'openai-completions',
        { disabled: true },
        'default',
        {
          temperature: 1,
          top_p: 1,
          top_k: 5,
          frequency_penalty: 1,
          presence_penalty: 1,
          cached_content: 'cache',
        },
        { model: { ...model, modelId: 'gemini-3-pro' } },
      ),
    ).toEqual({ cached_content: 'cache' });
  });

  test.each([2, 2.5])(
    'clamps DashScope Qwen temperature %s below the provider limit',
    (temperature) => {
      const parameters: PiRequestParameters = {
        model: { ...model, providerId: 'dashscope', modelId: 'qwen3-max' },
        profile: { disabled: true },
        selection: 'default',
      };
      expect(
        applyPiRequestParameters({}, 'openai-completions', parameters, 4096, temperature),
      ).toEqual({ temperature: 1.9 });
    },
  );

  test('clamps a cloned DashScope provider using the preset identity', () => {
    const parameters: PiRequestParameters = {
      model: { ...qwen, providerId: 'custom-dashscope' },
      providerId: 'dashscope',
      profile: { disabled: true },
      selection: 'default',
    };
    expect(applyPiRequestParameters({}, 'openai-completions', parameters, 4096, 2)).toEqual({
      temperature: 1.9,
    });
  });

  test.each([
    'openai-completions',
    'openai-responses',
    'azure-openai-responses',
    'anthropic-messages',
  ] as const)('sends the resolved service tier as service_tier on %s', (api) => {
    expect(apply(api, { disabled: true }, 'default', {}, { serviceTier: 'flex' })).toMatchObject({
      service_tier: 'flex',
    });
  });

  test('replaces the automatic Responses service_tier with a declared custom wire key', () => {
    const payload = { service_tier: 'flex' };
    const result = apply('openai-responses', { disabled: true }, 'default', payload, {
      serviceTier: 'flex',
      serviceTierKey: 'priority_class',
    });
    expect(result).toMatchObject({ priority_class: 'flex' });
    expect(result).not.toHaveProperty('service_tier');
    expect(payload).toEqual({ service_tier: 'flex' });
  });

  test('omits temperature when the Anthropic profile emits between_tools thinking', () => {
    const profile: ReasoningWireProfile = {
      auto: {
        operations: [
          { target: 'thinking.type', value: { source: 'literal', value: 'between_tools' } },
        ],
      },
    };
    expect(apply('anthropic-messages', profile, 'auto', { temperature: 1 })).toEqual({
      thinking: { type: 'between_tools' },
    });
  });

  test('clamps ultra to high for legacy budget calculation and heals non-finite Anthropic max_tokens', () => {
    expect(clampReasoning('ultra')).toBe('high');
    expect(adjustMaxTokensForThinking(4096, 8192, 'ultra')).toEqual({
      maxTokens: 8192,
      thinkingBudget: 7168,
    });
    expect(
      apply('anthropic-messages', {}, 'high', { max_tokens: Number.NaN }, {}, 4096),
    ).toMatchObject({
      max_tokens: 4096,
    });
  });

  test('enables thinking for DashScope Responses web_extractor when the model default is delegated', () => {
    const payload = { tools: [{ type: 'web_search' }, { type: 'web_extractor' }] };
    expect(
      apply('openai-responses', {}, 'default', payload, { providerId: 'dashscope' }),
    ).toMatchObject({
      ...payload,
      enable_thinking: true,
    });
    const explicitOffProfile: ReasoningWireProfile = {
      off: {
        operations: [{ target: 'enable_thinking', value: { source: 'literal', value: false } }],
      },
    };
    expect(
      apply('openai-responses', explicitOffProfile, 'off', payload, { providerId: 'dashscope' }),
    ).toMatchObject({
      ...payload,
      enable_thinking: false,
    });
    expect(apply('openai-responses', {}, 'default', payload)).not.toHaveProperty('enable_thinking');
  });

  test('enables thinking for DashScope Chat native fetch when the model default is delegated', () => {
    const payload = { enable_search: true, search_options: { search_strategy: 'agent_max' } };
    const provider = { providerId: 'dashscope' };
    expect(apply('openai-completions', {}, 'default', payload, provider)).toMatchObject({
      ...payload,
      enable_thinking: true,
    });
    const searchOnly = { ...payload, search_options: { search_strategy: 'agent' } };
    expect(apply('openai-completions', {}, 'default', searchOnly, provider)).not.toHaveProperty(
      'enable_thinking',
    );
    expect(apply('openai-completions', {}, 'default', payload)).not.toHaveProperty(
      'enable_thinking',
    );
  });

  test('strips topK and stop sequences when parameterSupport marks them unsupported', () => {
    const parameters: PiRequestParameters = {
      model: {
        ...model,
        parameterSupport: {
          temperature: { supported: false },
          topP: { supported: false },
          topK: { supported: false },
          frequencyPenalty: false,
          presencePenalty: false,
          maxTokens: true,
          stopSequences: false,
          systemMessage: true,
        },
      },
      profile: { disabled: true },
      selection: 'default',
    };
    const payload = {
      temperature: 0.7,
      topP: 0.9,
      top_p: 0.9,
      topK: 40,
      top_k: 40,
      frequencyPenalty: 0.5,
      frequency_penalty: 0.5,
      presencePenalty: 0.5,
      presence_penalty: 0.5,
      stop: ['END'],
      stop_sequences: ['END'],
      stopSequences: ['END'],
      max_tokens: 4096,
    };

    expect(applyPiRequestParameters(payload, 'openai-completions', parameters, 4096, 0.7)).toEqual({
      max_tokens: 4096,
    });
  });

  test.each(['gemini', 'google'])(
    'injects default BLOCK_NONE safetySettings for built-in %s on google-generative-ai even without initial config or sampling',
    (providerId) => {
      const gemini3 = { ...model, providerId: 'custom-copy', modelId: 'gemini-3-flash-preview' };
      const payload = {};
      const result = apply('google-generative-ai', { disabled: true }, 'default', payload, {
        model: gemini3,
        providerId,
      });

      expect(result).toEqual({
        config: {
          safetySettings: GEMINI_DEFAULT_SAFETY_SETTINGS,
        },
      });
      const safetySettings = (result.config as Record<string, unknown>).safetySettings as {
        category: string;
        threshold: string;
      }[];
      expect(safetySettings).toHaveLength(5);
      expect(safetySettings).not.toBe(GEMINI_DEFAULT_SAFETY_SETTINGS);
      expect(safetySettings[0]).not.toBe(GEMINI_DEFAULT_SAFETY_SETTINGS[0]);
      safetySettings[0].threshold = 'BLOCK_LOW_AND_ABOVE';
      expect(GEMINI_DEFAULT_SAFETY_SETTINGS[0].threshold).toBe('BLOCK_NONE');
      expect(payload).toEqual({});
    },
  );

  test.each([
    ['explicit empty array', []],
    [
      'custom threshold',
      [{ category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_MEDIUM_AND_ABOVE' }],
    ],
  ])('preserves existing config.safetySettings (%s) for built-in gemini', (_label, existing) => {
    const payload = { config: { safetySettings: existing } };
    const result = apply('google-generative-ai', { disabled: true }, 'default', payload, {
      model: { ...model, modelId: 'gemini-3-pro' },
      providerId: 'gemini',
    });
    expect((result.config as Record<string, unknown>).safetySettings).toEqual(existing);
  });

  test.each([
    ['google-vertex', 'gemini'],
    ['google-vertex', 'vertexai'],
    ['google-generative-ai', 'custom-relay'],
    ['openai-completions', 'gemini'],
    ['openai-responses', 'gemini'],
    ['anthropic-messages', 'gemini'],
  ] as const)('does not inject safetySettings for %s with providerId %s', (api, providerId) => {
    const result = apply(
      api,
      { disabled: true },
      'default',
      {},
      { model: { ...model, modelId: 'gemini-3-pro' }, providerId },
    );
    expect(result).not.toHaveProperty('config.safetySettings');
    expect(result).not.toHaveProperty('safetySettings');
  });
});
