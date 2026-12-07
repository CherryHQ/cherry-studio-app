import {
  getSupportedThinkingLevels,
  type AssistantMessage,
  type Message,
} from '@earendil-works/pi-ai';
import {
  decodeThinkingSignature,
  encodeThinkingSignature,
} from '@earendil-works/pi-ai/api/openai-completions-reasoning';
import { THINKING_LEVELS } from '@earendil-works/pi-ai/providers/model-schema';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import {
  applyPiContextCompatibility,
  applyPiRequestCompatibility,
} from '../piContextCompatibility';
import { emptyAssistantMessage } from '../piStreamEvents';

const responsesModel = {
  api: 'openai-responses',
  id: 'deepseek-flash',
  provider: 'relay',
  baseUrl: 'https://relay.test/v1',
  name: 'DeepSeek',
  input: ['text'] as ['text'],
  reasoning: true,
  contextWindow: 64_000,
  maxTokens: 256,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
} as const;

const anthropicModel = {
  api: 'anthropic-messages',
  id: 'claude-opus-5-5',
  provider: 'anthropic',
  baseUrl: 'https://api.anthropic.com/v1',
} as const;

const ANTHROPIC_BETA = 'thinking-binding-controls-2026-08-01';

describe('patched pi-ai runtime', () => {
  test('supports ultra for models with an explicit wire mapping', () => {
    expect(THINKING_LEVELS).toContain('ultra');
    expect(getSupportedThinkingLevels(responsesModel)).not.toContain('ultra');
    expect(
      getSupportedThinkingLevels({ ...responsesModel, thinkingLevelMap: { ultra: 'ultra' } }),
    ).toContain('ultra');
  });

  test('round-trips encrypted Completions reasoning and its details', () => {
    const signature = {
      kind: 'encrypted',
      encryptedContent: 'encrypted-thinking',
      details: [{ type: 'reasoning.encrypted', data: 'encrypted-detail' }],
    } satisfies Parameters<typeof encodeThinkingSignature>[0];
    expect(decodeThinkingSignature(encodeThinkingSignature(signature))).toEqual(signature);
  });
});

function toolCall(id: string): AssistantMessage['content'][number] {
  return { type: 'toolCall', id, name: 'lookup', arguments: {} };
}

function toolResult(toolCallId: string): Message {
  return {
    role: 'toolResult',
    toolCallId,
    toolName: 'lookup',
    content: [{ type: 'text', text: 'done' }],
    timestamp: 0,
    isError: false,
  };
}

test('Gemini skips sentinel insertion on parallel siblings of a signed call', () => {
  const signed = { type: 'function', extra_content: { google: { thought_signature: ' sig ' } } };
  const unsigned = { type: 'function', extra_content: { google: { metadata: 'keep' } } };
  const payload = {
    messages: [
      { role: 'assistant', tool_calls: [signed, unsigned] },
      { role: 'assistant', tool_calls: [unsigned, unsigned, signed] },
    ],
  };
  const model = {
    ...responsesModel,
    api: 'openai-completions',
    id: 'google/gemini-3-pro',
  } as const;
  expect(applyPiRequestCompatibility(payload, model)).toEqual({
    messages: [
      payload.messages[0],
      {
        role: 'assistant',
        tool_calls: [
          {
            ...unsigned,
            extra_content: {
              google: { metadata: 'keep', thought_signature: 'skip_thought_signature_validator' },
            },
          },
          unsigned,
          signed,
        ],
      },
    ],
  });
  expect(unsigned.extra_content.google).toEqual({ metadata: 'keep' });
});

test.each([
  { type: 'thinking', signature: ' signature ' },
  { type: 'redacted_thinking', data: 'encrypted' },
])('binds first-party Anthropic replay credentials with adaptive thinking: $type', (block) => {
  const payload = {
    messages: [{ role: 'assistant', content: [block] }],
    betas: ['existing-beta', ANTHROPIC_BETA, ANTHROPIC_BETA],
  };
  const binding = { prefix_mismatch_behavior: 'drop_block' };
  expect(applyPiRequestCompatibility(payload, anthropicModel)).toEqual({
    ...payload,
    thinking: { type: 'adaptive', block_binding: binding },
    betas: ['existing-beta', ANTHROPIC_BETA],
  });

  const adaptive = { ...payload, thinking: { type: 'adaptive', display: 'summarized' } };
  expect(applyPiRequestCompatibility(adaptive, anthropicModel)).toMatchObject({
    thinking: { ...adaptive.thinking, block_binding: binding },
  });
  expect(adaptive.thinking).not.toHaveProperty('block_binding');
});

test('requires eligible Anthropic wire identity and a non-empty credential', () => {
  const payload = {
    messages: [{ role: 'assistant', content: [{ type: 'thinking', signature: 'signature' }] }],
  };
  for (const model of [
    { ...anthropicModel, provider: 'relay' },
    { ...anthropicModel, baseUrl: 'https://api.anthropic.com.relay.test' },
    { ...anthropicModel, baseUrl: 'invalid-url' },
    { ...anthropicModel, id: 'anthropic/claude-opus-5-5' },
    { ...anthropicModel, id: 'claude-opus-4-7' },
  ]) {
    expect(applyPiRequestCompatibility(payload, model)).toBe(payload);
  }

  const dated = { ...payload, model: 'claude-mythos-5-2-20260801' };
  expect(applyPiRequestCompatibility(dated, anthropicModel)).toHaveProperty(
    'thinking.block_binding',
  );
  for (const thinking of [null, { type: 'enabled' }, { type: 'adaptive', block_binding: null }]) {
    const customized = { ...payload, thinking };
    expect(applyPiRequestCompatibility(customized, anthropicModel)).toBe(customized);
  }

  const blankSignature = {
    messages: [{ role: 'assistant', content: [{ type: 'thinking', signature: '  ' }] }],
  };
  expect(applyPiRequestCompatibility(blankSignature, anthropicModel)).toBe(blankSignature);
});

test.each(['disabled', 'between_tools'])('removes block_binding with %s thinking', (type) => {
  const thinking = { type, block_binding: { prefix_mismatch_behavior: 'drop_block' } };
  expect(applyPiRequestCompatibility({ thinking }, anthropicModel)).toEqual({ thinking: { type } });
  expect(thinking).toHaveProperty('block_binding');
});

test.each([
  ['huggingface', undefined],
  ['custom', 'huggingface'],
] as const)(
  'HuggingFace Responses strips replayed thinking from the transcript and final payload (%s, %s)',
  (provider, preset) => {
    const model = { ...responsesModel, id: 'another-model', provider };
    const thinking = { type: 'thinking', thinking: 'private', thinkingSignature: '{}' } as const;
    const text = { type: 'text', text: 'Narration' } as const;
    const assistant = { ...emptyAssistantMessage(model), content: [thinking, text, toolCall('a')] };
    const context = normalizeContext({ messages: [assistant, toolResult('a')] });
    expect(applyPiContextCompatibility(context, model, undefined, preset).messages).toEqual([
      { ...assistant, content: [text, assistant.content[2]] },
      context.messages[1],
    ]);
    expect(context.messages[0]).toBe(assistant);
    expect(assistant.content[0]).toBe(thinking);

    const payload = {
      input: [{ type: 'reasoning' }, { type: 'function_call' }, { type: 'function_call_output' }],
    };
    expect(applyPiRequestCompatibility(payload, model, undefined, preset)).toEqual({
      input: payload.input.slice(1),
    });
    expect(
      applyPiRequestCompatibility(
        payload,
        { ...model, api: 'azure-openai-responses' },
        undefined,
        preset,
      ),
    ).toBe(payload);
  },
);

test('DeepSeek moves matched calls after narration for consecutive results and preserves unmatched calls', () => {
  const left = toolCall('a|fc_a');
  const right = toolCall('b');
  const unmatched = toolCall('unmatched');
  const lateCall = toolCall('late');
  const text = { type: 'text', text: 'Wait for lookup' } as const;
  const empty = { type: 'text', text: '' } as const;
  const thinking = { type: 'thinking', thinking: 'How to find it' } as const;
  const assistant = {
    ...emptyAssistantMessage(responsesModel),
    content: [left, thinking, right, unmatched, text, lateCall, empty],
  };
  const results = [toolResult('a|fc_a'), toolResult('b'), toolResult('late')];
  const context = normalizeContext({ messages: [assistant, ...results] });
  expect(applyPiContextCompatibility(context, responsesModel).messages).toEqual([
    { ...assistant, content: [thinking, unmatched, text, left, right, lateCall, empty] },
    ...results,
  ]);
  expect(assistant.content[0]).toBe(left);

  const separated = normalizeContext({
    messages: [assistant, { role: 'user', content: 'Next', timestamp: 0 }, ...results],
  });
  expect(applyPiContextCompatibility(separated, responsesModel).messages[0]).toBe(assistant);
  expect(applyPiContextCompatibility(context, { ...responsesModel, id: 'gpt-5' })).toBe(context);
});

test('DeepSeek Responses replays rebuilt calls and results with clean call IDs', () => {
  const model = { ...responsesModel, provider: 'deepseek' };
  const callId = 'call_00_dQFaKAZektTOOVYo';
  const id = `${callId}|bf2169c3-0df7-4a95-8580-1b507ca7eece`;
  const call = toolCall(id);
  const text = { type: 'text', text: 'Looking up the answer' } as const;
  const assistant = { ...emptyAssistantMessage(model), api: 'cherry', content: [call, text] };
  const result = toolResult(id);
  const liveId = 'call_01_live|live-item';
  const live = { ...emptyAssistantMessage(model), content: [toolCall(liveId)] };
  const liveResult = toolResult(liveId);
  const context = normalizeContext({ messages: [assistant, result, live, liveResult] });

  const compatible = applyPiContextCompatibility(context, model);
  expect(compatible.messages).toEqual([
    { ...assistant, content: [text, { ...call, id: callId }] },
    { ...result, toolCallId: callId },
    live,
    liveResult,
  ]);
  expect(compatible.messages[2]).toBe(live);
  expect(compatible.messages[3]).toBe(liveResult);
  expect(context.messages).toEqual([assistant, result, live, liveResult]);
  expect(assistant.content).toEqual([toolCall(id), text]);
  expect(result).toHaveProperty('toolCallId', id);
});

test.each([
  { otherId: 'call_00_shared|item_2', api: 'cherry' },
  { otherId: 'call_00_shared|item_2', api: 'openai-responses' },
  { otherId: 'call_00_shared', api: 'openai-responses' },
])('keeps a rebuilt ID when $otherId from $api occupies its prefix', ({ otherId, api }) => {
  const model = { ...responsesModel, provider: 'deepseek' };
  const id = 'call_00_shared|item_1';
  const context = normalizeContext({
    messages: [
      { ...emptyAssistantMessage(model), api: 'cherry', content: [toolCall(id)] },
      toolResult(id),
      { ...emptyAssistantMessage(model), api, content: [toolCall(otherId)] },
      toolResult(otherId),
    ],
  });

  expect(applyPiContextCompatibility(context, model)).toBe(context);
});

test.each(['openai', 'openai-codex', 'opencode'])(
  'preserves Responses item IDs for %s',
  (provider) => {
    const model = { ...responsesModel, id: 'gpt-5', provider };
    const id = 'call_00_kept|fc_kept';
    const context = normalizeContext({
      messages: [
        { ...emptyAssistantMessage(model), api: 'cherry', content: [toolCall(id)] },
        toolResult(id),
      ],
    });

    expect(applyPiContextCompatibility(context, model)).toBe(context);
  },
);
