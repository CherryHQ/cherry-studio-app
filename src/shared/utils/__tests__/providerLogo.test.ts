import {
  formatProviderLogoKey,
  normalizeProviderLogoKey,
  parseProviderLogoKey,
} from '../providerLogo';

describe('providerLogo', () => {
  test('formats and parses icon:<id> keys', () => {
    expect(formatProviderLogoKey('openai')).toBe('icon:openai');
    expect(formatProviderLogoKey(' aws-bedrock ')).toBe('icon:aws-bedrock');
    expect(parseProviderLogoKey('icon:openai')).toBe('openai');
    expect(parseProviderLogoKey(' icon:azure-openai ')).toBe('azure-openai');
    expect(parseProviderLogoKey('icon:')).toBeUndefined();
    expect(parseProviderLogoKey('https://example.com/logo.png')).toBeUndefined();
    expect(parseProviderLogoKey(null)).toBeUndefined();
  });

  test('normalizes valid logoKey inputs and rejects non-icon URLs or malformed values', () => {
    expect(normalizeProviderLogoKey(undefined)).toEqual({ ok: true, value: null });
    expect(normalizeProviderLogoKey(null)).toEqual({ ok: true, value: null });
    expect(normalizeProviderLogoKey('  ')).toEqual({ ok: true, value: null });
    expect(normalizeProviderLogoKey(' icon:deepseek ')).toEqual({
      ok: true,
      value: 'icon:deepseek',
    });
    expect(normalizeProviderLogoKey('https://example.com/a.png')).toEqual({ ok: false });
    expect(normalizeProviderLogoKey('data:image/png;base64,abc')).toEqual({ ok: false });
    expect(normalizeProviderLogoKey('icon:bad/path')).toEqual({ ok: false });
  });
});
