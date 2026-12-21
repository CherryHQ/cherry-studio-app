import { readAiFailureDetail } from '../aiFailureDetail';

// Synthetic response body stored in a provider failure snapshot.
const RESPONSE_BODY =
  '{"error":{"err_code":-10003,"param":"thinking.display","message":"Parameter error."}}';

describe('readAiFailureDetail', () => {
  test('shows the rejected parameter as a separate fact', () => {
    expect(
      readAiFailureDetail({
        source: { layer: 'provider' },
        context: { statusCode: 400, responseBody: '{"error":{"param":"reasoning_effort"}}' },
      }).facts,
    ).toContainEqual({ labelKey: 'chat.errorPart.detail.parameter', value: 'reasoning_effort' });
  });

  test.each(['provider_error', 'runtime_error', undefined])(
    'shows the provider code from an existing snapshot with source code %p',
    (code) => {
      const detail = readAiFailureDetail({
        source: { layer: 'provider', code },
        message: 'Unsupported parameter: thinking.display',
        context: { statusCode: 503, responseBody: RESPONSE_BODY },
      });
      expect(detail.facts).toEqual(
        expect.arrayContaining([
          { labelKey: 'chat.errorPart.detail.source', value: 'provider · -10003' },
          { labelKey: 'chat.errorPart.detail.status', value: 503 },
        ]),
      );
      expect(detail.responseBody).toBe(RESPONSE_BODY);
      expect(detail.message).toBe('Unsupported parameter: thinking.display');
    },
  );

  // Synthetic source scopes and codes for the same response fixture.
  test.each([
    ['provider', 'access_denied'],
    ['provider', 'insufficient_credit'],
    ['provider', 'invalid_request_error'],
    ['host', 'provider_error'],
    ['runtime', 'runtime_error'],
  ])('preserves the %s source code %s', (layer, code) => {
    const detail = readAiFailureDetail({
      source: { layer, code },
      context: { responseBody: RESPONSE_BODY },
    });
    expect(detail.facts).toContainEqual({
      labelKey: 'chat.errorPart.detail.source',
      value: `${layer} · ${code}`,
    });
  });

  test('uses a structured provider type when there is no provider code', () => {
    // Synthetic response with only a provider type.
    const detail = readAiFailureDetail({
      source: { layer: 'provider', code: 'provider_error' },
      context: { responseBody: '{"error":{"type":"invalid_request_error"}}' },
    });
    expect(detail.facts).toContainEqual({
      labelKey: 'chat.errorPart.detail.source',
      value: 'provider · invalid_request_error',
    });
  });

  test('keeps the source placeholder and message for an unstructured parameter error', () => {
    // Synthetic failure with a generic message and no response body.
    const message = 'Parameter error. Please check your request parameters.';
    const detail = readAiFailureDetail({
      source: { layer: 'provider', code: 'provider_error' },
      message,
    });
    expect(detail).toEqual({
      facts: [{ labelKey: 'chat.errorPart.detail.source', value: 'provider · provider_error' }],
      message,
    });
  });

  test('includes sanitized protocol and request URL facts when present in context', () => {
    const detail = readAiFailureDetail({
      reasonCode: 'unknown',
      source: { layer: 'provider', code: 'runtime_error' },
      context: {
        stage: 'poll',
        taskId: 'task_123',
        statusCode: 400,
        providerId: 'aihubmix',
        modelId: 'gpt-image-2.6-sunburst',
        protocol: 'aihubmix-async-images',
        requestUrl: 'https://aihubmix.com/ai/v1/images/generations',
      },
    });
    expect(detail.facts).toEqual(
      expect.arrayContaining([
        { labelKey: 'chat.errorPart.detail.stage', value: 'poll' },
        { labelKey: 'chat.errorPart.detail.taskId', value: 'task_123' },
        { labelKey: 'chat.errorPart.detail.protocol', value: 'aihubmix-async-images' },
        {
          labelKey: 'chat.errorPart.detail.requestUrl',
          value: 'https://aihubmix.com/ai/v1/images/generations',
        },
      ]),
    );
  });

  test('keeps only the facts that exist, in reading order', () => {
    expect(
      readAiFailureDetail({
        code: 'EXECUTION_FAILED',
        message: '  OpenAI API error (403): access denied  ',
        reasonCode: 'permission',
        retryable: false,
        source: { layer: 'provider', code: 'access_denied' },
        context: { statusCode: 403, modelId: 'gpt-test', finishReason: '' },
      }),
    ).toEqual({
      message: 'OpenAI API error (403): access denied',
      facts: [
        { labelKey: 'chat.errorPart.detail.reason', value: 'permission' },
        { labelKey: 'chat.errorPart.detail.source', value: 'provider \u00B7 access_denied' },
        { labelKey: 'chat.errorPart.detail.status', value: 403 },
        { labelKey: 'chat.errorPart.detail.model', value: 'gpt-test' },
      ],
    });
  });

  test('falls back to the serialized error name and tolerates missing snapshot fields', () => {
    expect(
      readAiFailureDetail({
        code: 'EXECUTION_FAILED',
        message: '',
        name: 'TypeError',
        retryable: false,
        source: 'not-a-record',
        context: { statusCode: '500' },
      }),
    ).toEqual({
      facts: [{ labelKey: 'chat.errorPart.detail.name', value: 'TypeError' }],
    });
  });
});
