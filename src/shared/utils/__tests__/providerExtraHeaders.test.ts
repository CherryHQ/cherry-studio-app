import {
  areProviderExtraHeadersEqual,
  normalizeProviderExtraHeaders,
  removeProviderExtraHeader,
  replaceProviderExtraHeader,
  validateProviderExtraHeaderDraft,
  validateProviderExtraHeaders,
} from '../providerExtraHeaders';

describe('providerExtraHeaders', () => {
  describe('validateProviderExtraHeaderDraft', () => {
    it('accepts valid CommandCode-Session-Id header and trims surrounding whitespace', () => {
      expect(
        validateProviderExtraHeaderDraft(
          { name: ' CommandCode-Session-Id ', value: ' 550e8400-e29b-41d4-a716-446655440000 ' },
          {},
        ),
      ).toEqual({});
    });

    it('rejects empty names, spaces, and invalid RFC 7230 characters', () => {
      expect(validateProviderExtraHeaderDraft({ name: '   ', value: 'v' }, {})).toEqual({
        nameError: 'empty-name',
      });
      expect(validateProviderExtraHeaderDraft({ name: 'X Custom', value: 'v' }, {})).toEqual({
        nameError: 'invalid-name',
      });
      expect(validateProviderExtraHeaderDraft({ name: 'X-Bad:Name', value: 'v' }, {})).toEqual({
        nameError: 'invalid-name',
      });
    });

    it('rejects case-insensitive duplicates except when editing the same header', () => {
      const existing = { 'CommandCode-Session-Id': 'uuid-1', 'X-Other': '2' };
      expect(
        validateProviderExtraHeaderDraft(
          { name: 'commandcode-session-id', value: 'uuid-2' },
          existing,
        ),
      ).toEqual({ nameError: 'duplicate-name' });
      expect(
        validateProviderExtraHeaderDraft(
          { name: 'commandcode-session-id', value: 'uuid-2' },
          existing,
          'CommandCode-Session-Id',
        ),
      ).toEqual({});
      expect(
        validateProviderExtraHeaderDraft(
          { name: 'x-other', value: 'uuid-2' },
          existing,
          'CommandCode-Session-Id',
        ),
      ).toEqual({ nameError: 'duplicate-name' });
    });

    it('rejects empty values and control characters (CR, LF, NUL)', () => {
      expect(validateProviderExtraHeaderDraft({ name: 'X-Test', value: '   ' }, {})).toEqual({
        valueError: 'empty-value',
      });
      expect(validateProviderExtraHeaderDraft({ name: 'X-Test', value: 'a\r\nb' }, {})).toEqual({
        valueError: 'invalid-value',
      });
      expect(validateProviderExtraHeaderDraft({ name: 'X-Test', value: 'a\nb' }, {})).toEqual({
        valueError: 'invalid-value',
      });
      expect(validateProviderExtraHeaderDraft({ name: 'X-Test', value: 'a\0b' }, {})).toEqual({
        valueError: 'invalid-value',
      });
      expect(validateProviderExtraHeaderDraft({ name: 'X-Test', value: 'a\tb' }, {})).toEqual({});
    });
  });

  describe('validateProviderExtraHeaders', () => {
    it('treats undefined as an empty record', () => {
      expect(validateProviderExtraHeaders(undefined)).toEqual({ ok: true, value: {} });
    });

    it('rejects non-objects and arrays', () => {
      expect(validateProviderExtraHeaders(null).ok).toBe(false);
      expect(validateProviderExtraHeaders([]).ok).toBe(false);
      expect(validateProviderExtraHeaders('invalid').ok).toBe(false);
    });

    it('validates and trims valid header maps', () => {
      expect(
        validateProviderExtraHeaders({
          ' CommandCode-Session-Id ': ' uuid-123 ',
          'X-Trace': 'abc',
        }),
      ).toEqual({
        ok: true,
        value: {
          'CommandCode-Session-Id': 'uuid-123',
          'X-Trace': 'abc',
        },
      });
    });

    it('rejects invalid names, duplicate case-insensitive keys, non-strings, empty or CRLF values', () => {
      const result = validateProviderExtraHeaders({
        'Bad Name': 'ok',
        'X-Dup': '1',
        'x-dup': '2',
        'X-Empty': '   ',
        'X-Crlf': 'bad\nvalue',
        'X-Num': 123,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.length).toBeGreaterThanOrEqual(5);
      }
    });
  });

  describe('normalizeProviderExtraHeaders', () => {
    it('trims entries, skips invalid ones, and deduplicates case-insensitively keeping the latest casing', () => {
      expect(
        normalizeProviderExtraHeaders({
          ' ': 'skip',
          'Bad Name': 'skip',
          'X-Empty': '  ',
          'X-Crlf': 'a\rb',
          'X-First': ' 1 ',
          'x-first': ' 2 ',
          'CommandCode-Session-Id': ' uuid-1 ',
        }),
      ).toEqual({
        'x-first': '2',
        'CommandCode-Session-Id': 'uuid-1',
      });
    });
  });

  describe('areProviderExtraHeadersEqual', () => {
    it('compares normalized entries and detects key casing or value edits', () => {
      expect(
        areProviderExtraHeadersEqual({ 'X-A': '1', 'X-B': '2' }, { 'X-B': ' 2 ', 'X-A': '1' }),
      ).toBe(true);
      expect(areProviderExtraHeadersEqual({ 'X-A': '1' }, { 'x-a': '1' })).toBe(false);
      expect(areProviderExtraHeadersEqual({ 'X-A': '1' }, { 'X-A': '2' })).toBe(false);
      expect(areProviderExtraHeadersEqual(undefined, {})).toBe(true);
    });
  });

  describe('replaceProviderExtraHeader', () => {
    it('appends new headers and preserves order on rename or case-only rename', () => {
      const base = { 'X-One': '1', 'X-Two': '2', 'X-Three': '3' };
      expect(Object.entries(replaceProviderExtraHeader(base, 'X-Four', '4'))).toEqual([
        ['X-One', '1'],
        ['X-Two', '2'],
        ['X-Three', '3'],
        ['X-Four', '4'],
      ]);

      expect(Object.entries(replaceProviderExtraHeader(base, 'x-two', '20', 'X-Two'))).toEqual([
        ['X-One', '1'],
        ['x-two', '20'],
        ['X-Three', '3'],
      ]);

      expect(
        Object.entries(
          replaceProviderExtraHeader(base, 'CommandCode-Session-Id', 'uuid-1', 'X-Two'),
        ),
      ).toEqual([
        ['X-One', '1'],
        ['CommandCode-Session-Id', 'uuid-1'],
        ['X-Three', '3'],
      ]);
    });
  });

  describe('removeProviderExtraHeader', () => {
    it('removes matching header case-insensitively without mutating input', () => {
      const base = { 'CommandCode-Session-Id': 'uuid-1', 'X-Keep': 'yes' };
      expect(removeProviderExtraHeader(base, 'commandcode-session-id')).toEqual({
        'X-Keep': 'yes',
      });
      expect(base).toEqual({ 'CommandCode-Session-Id': 'uuid-1', 'X-Keep': 'yes' });
    });
  });
});
