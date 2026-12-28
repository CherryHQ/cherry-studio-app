import providerModels from '@cherrystudio/provider-registry/data/provider-models.json';

import {
  diagnosticErrorCode,
  diagnosticIdentifier,
  diagnosticModelIdentifier,
} from '../diagnosticIdentifier';

describe('diagnosticIdentifier & diagnosticModelIdentifier', () => {
  it('keeps diagnosticIdentifier strict while admitting all built-in provider apiModelIds via diagnosticModelIdentifier', () => {
    const overrides = providerModels.overrides.filter((override) => override.apiModelId);
    expect(overrides.length).toBeGreaterThan(1000);
    for (const override of overrides) {
      expect(diagnosticModelIdentifier(override.apiModelId)).toBe(override.apiModelId);
    }

    // Standard diagnosticIdentifier remains strict for non-model fields.
    expect(diagnosticIdentifier('claude-haiku-4-5@20251001')).toBeUndefined();
    expect(diagnosticIdentifier('deepseek/deepseek-v3.2(free)')).toBeUndefined();
    expect(diagnosticIdentifier('/maas/deepseek-ai/DeepSeek-V3.2')).toBeUndefined();
    expect(diagnosticIdentifier('~anthropic/claude-haiku-latest')).toBeUndefined();
    expect(diagnosticIdentifier('claude-opus-4-6[1m]')).toBeUndefined();
  });

  it.each([
    'alice@example.com',
    'user@corp',
    '/Users/alice/notes.md',
    '/var/mobile/secret',
    '~/Documents/secret.pdf',
    '~alice/Documents/secret.pdf',
    '~root/.ssh/id_rsa',
    '/maas/x/../../etc/passwd',
    '/maas/10.0.0.42/private-model',
    'a/../b',
    'C:/Users/alice/secret.txt',
    'https://private.internal/model',
    '10.0.0.8:5000/team/llama@001',
    '10.0.0.8/team/llama',
    '192.168.1.5',
    'inference.corp.internal:5000/team/model@001',
    'inference.corp.internal/team/model',
    'inference.corp.internal',
    'localhost:11434',
    '[::1]:8000/model',
    'fe80::1/model',
    'sk-live-secret(free)',
    'Bearer token',
    'model with spaces',
    'x'.repeat(161),
  ])('rejects private or unsafe model identifier %s', (value) => {
    expect(diagnosticModelIdentifier(value)).toBeUndefined();
  });

  it('admits bounded symbolic/numeric error codes while rejecting network addresses and long IDs', () => {
    for (const valid of [
      'SQLITE_FULL',
      'ERR_BAD_REQUEST',
      'rate_limit_exceeded',
      'execution-limit',
      'InvalidParameter.UnsupportedValue',
      'rejected:INVALID_PARAMETER:parameter_price_id',
      '429',
      '99991672',
    ]) {
      expect(diagnosticErrorCode(valid)).toBe(valid);
    }

    for (const invalid of [
      '10.12.0.7',
      '10.0.0.8:5000',
      'internal.gateway.example',
      'proxy.internal',
      'gateway.local',
      '123456789012',
      'order_123456789012',
      '550e8400-e29b-41d4-a716-446655440000',
      '0123456789abcdef01234567',
      'v1/internal/orders',
      '-10003',
      'Bearer-secret',
    ]) {
      expect(diagnosticErrorCode(invalid)).toBeUndefined();
    }
  });
});
