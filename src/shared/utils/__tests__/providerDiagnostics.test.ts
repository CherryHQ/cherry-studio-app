import {
  readProviderErrorDiagnostics,
  summarizeResponsesRequestParameters,
} from '../providerDiagnostics';

test('extracts only known Responses request option values', () => {
  expect(
    summarizeResponsesRequestParameters({
      input: [{ role: 'user', content: 'private conversation' }],
      instructions: 'private instructions',
      prompt: { id: 'private-prompt' },
      messages: [{ role: 'developer', content: 'private message' }],
      apiKey: 'sk-private',
      headers: { Authorization: 'Bearer private' },
      reasoning: { effort: 'high', summary: 'auto', encrypted_content: 'private-data' },
      include: ['reasoning.encrypted_content', 'file_search_call.results', 'private-include'],
      max_output_tokens: 4096,
      text: {
        verbosity: 'low',
        format: { type: 'json_schema', name: 'private-name', schema: { secret: 'private' } },
      },
      truncation: 'disabled',
      prompt_cache_key: 'private-session',
    }),
  ).toEqual({
    'gen_ai.request.reasoning.effort': 'high',
    'gen_ai.request.reasoning.summary': 'auto',
    'gen_ai.request.include': 'reasoning.encrypted_content|file_search_call.results',
    'gen_ai.request.max_tokens': 4096,
    'gen_ai.request.text.verbosity': 'low',
    'gen_ai.request.text.format.type': 'json_schema',
    'gen_ai.request.truncation': 'disabled',
  });
});

test('drops arbitrary values and malformed shapes even under known request fields', () => {
  expect(
    summarizeResponsesRequestParameters({
      reasoning: { effort: 'private-effort', summary: 'private-summary' },
      include: 'reasoning.encrypted_content',
      max_output_tokens: 'sk-private',
      text: { verbosity: 'private-verbosity', format: { type: 'private-format' } },
      truncation: { mode: 'disabled' },
    }),
  ).toEqual({});
});

test.each(['include', 'reasoning.effort', 'text.format.type', 'max_output_tokens'])(
  'reports only the public parameter root for %s',
  (param) => {
    expect(
      readProviderErrorDiagnostics({
        error: { param, message: 'private error message', apiKey: 'sk-private' },
      }),
    ).toEqual({ parameter: param.split('.')[0] });
  },
);

test('never reports credential or private parameter names', () => {
  expect(
    readProviderErrorDiagnostics({ error: { param: 'api_key', message: 'private message' } }),
  ).toEqual({});
  expect(
    readProviderErrorDiagnostics(undefined, "Unsupported parameter: 'private_parameter'"),
  ).toEqual({});
});
