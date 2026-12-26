import {
  diagnosticProviderCode,
  readProviderErrorDiagnostics,
  readProviderErrorMessage,
  summarizeResponsesRequestParameters,
} from '../providerDiagnostics';

describe('provider error codes', () => {
  // Synthetic provider envelopes covering each supported error location.
  test.each([-10003, '-10003'])('extracts err_code %p across envelopes', (err_code) => {
    for (const body of [
      { err_code },
      { error: { err_code } },
      { detail: { error: { err_code } } },
      { detail: { err_code } },
      { err_code, error: {} },
    ]) {
      expect(readProviderErrorDiagnostics(JSON.stringify(body))).toEqual({
        providerCode: '-10003',
      });
    }
  });

  // Synthetic provider codes, including an invalid credential-shaped code.
  test.each([
    ['invalid_request_error', 'invalid_request_error'],
    [undefined, '-10003'],
    ['sk-secret', '-10003'],
  ])('uses code %p before falling back to err_code', (code, providerCode) => {
    expect(readProviderErrorDiagnostics({ error: { code, err_code: -10003 } })).toEqual({
      providerCode,
    });
  });

  // Synthetic invalid identifiers, network addresses, and overly long numeric IDs.
  test.each([
    '-0',
    '-01',
    '01',
    '-private',
    '-sk-secret',
    'Bearer secret',
    '10.12.0.7',
    'internal.gateway.example',
    'proxy.internal',
    'order_123456789012',
    123456789012,
    '123456789012',
    -123456789012,
    '-123456789012',
    -1.5,
    -9007199254740992,
    '-9007199254740992',
    '9007199254740992',
  ])('rejects invalid provider code %p', (code) => {
    expect(diagnosticProviderCode(code)).toBeUndefined();
  });

  test.each([
    [0, '0'],
    ['0', '0'],
    [429, '429'],
    [99991672, '99991672'],
    ['InvalidParameter.UnsupportedValue', 'InvalidParameter.UnsupportedValue'],
  ])('preserves bounded provider code %p', (input, expected) => {
    expect(diagnosticProviderCode(input)).toBe(expected);
  });

  test('reports only structured public parameters in a generic parameter error', () => {
    // Synthetic provider error with and without a named parameter.
    const message = 'Parameter error. Please check your request parameters.';
    expect(readProviderErrorDiagnostics(undefined, message)).toEqual({});
    expect(readProviderErrorDiagnostics({ error: { message, param: 'thinking.display' } })).toEqual(
      {
        parameter: 'thinking',
      },
    );
    expect(
      readProviderErrorDiagnostics({ error: { message, param: 'private_field.sub' } }),
    ).toEqual({});
  });
});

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

test('reports ultra as a reviewed Responses effort', () => {
  expect(summarizeResponsesRequestParameters({ reasoning: { effort: 'ultra' } })).toEqual({
    'gen_ai.request.reasoning.effort': 'ultra',
  });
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

test('reads nested provider messages without parsing inline JSON examples inside plain strings', () => {
  expect(
    readProviderErrorMessage({
      detail: { error: { message: "To use tools, set reasoning_effort to 'none'." } },
    }),
  ).toBe("To use tools, set reasoning_effort to 'none'.");
  expect(
    readProviderErrorMessage(
      undefined,
      '400 {"error":{"message":"Function tools with reasoning_effort are not supported."}}',
    ),
  ).toBe('Function tools with reasoning_effort are not supported.');
  expect(
    readProviderErrorMessage(
      undefined,
      'Invalid value. Example payload: {"message":"set reasoning_effort to \'none\'"}',
    ),
  ).toBe('Invalid value. Example payload: {"message":"set reasoning_effort to \'none\'"}');
});
