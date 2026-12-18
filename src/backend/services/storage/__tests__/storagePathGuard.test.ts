import {
  assertDeletableCacheUri,
  isUriHeldByActiveLease,
  isUriWithinRoot,
  joinFileUri,
  normalizeFileUri,
} from '../storagePathGuard';

describe('storagePathGuard', () => {
  test('normalizes valid file URIs and rejects traversal, non-file schemes, and malformed paths', () => {
    expect(normalizeFileUri('file:///cache/PdfText/')).toBe('file:///cache/PdfText');
    expect(normalizeFileUri('file:///cache//PdfText///doc.json')).toBe(
      'file:///cache/PdfText/doc.json',
    );

    expect(normalizeFileUri('')).toBeNull();
    expect(normalizeFileUri('/cache/PdfText')).toBeNull();
    expect(normalizeFileUri('content://media/external/file/1')).toBeNull();
    expect(normalizeFileUri('https://example.com/cache')).toBeNull();
    expect(normalizeFileUri('file:///cache/../Documents/cherry.db')).toBeNull();
    expect(normalizeFileUri('file:///cache/./PdfText')).toBeNull();
    expect(normalizeFileUri('file:///cache/%2e%2e/Documents/cherry.db')).toBeNull();
    expect(normalizeFileUri('file:///cache/%252e%252e/Documents/cherry.db')).toBeNull();
    expect(normalizeFileUri('file:///cache/foo%2f..%2fbar')).toBeNull();
    expect(normalizeFileUri('file:///cache/sub\\escape')).toBeNull();
    expect(normalizeFileUri('file:///cache/null\0byte')).toBeNull();
    expect(normalizeFileUri('file:///cache/%ZZinvalid')).toBeNull();
  });

  test('joinFileUri joins safe child segments and rejects escape segments', () => {
    expect(joinFileUri('file:///documents/', 'Data', 'Files')).toBe('file:///documents/Data/Files');
    expect(joinFileUri('file:///cache', '..')).toBeNull();
    expect(joinFileUri('file:///cache', '%2e%2e')).toBeNull();
    expect(joinFileUri('file:///cache', 'sub/nested')).toBeNull();
    expect(joinFileUri('file:///cache', 'a\\b')).toBeNull();
  });

  test('isUriWithinRoot enforces strict containment and blocks prefix collisions', () => {
    expect(isUriWithinRoot('file:///cache/PdfText', 'file:///cache')).toBe(true);
    expect(isUriWithinRoot('file:///cache', 'file:///cache')).toBe(false);
    expect(isUriWithinRoot('file:///cache', 'file:///cache', { allowEqual: true })).toBe(true);
    expect(isUriWithinRoot('file:///cache-evil/PdfText', 'file:///cache')).toBe(false);
    expect(isUriWithinRoot('file:///documents/Data/Files', 'file:///cache')).toBe(false);
  });

  test('assertDeletableCacheUri blocks root deletion, external paths, traversal, and symlink escapes', () => {
    expect(assertDeletableCacheUri('file:///cache/PdfText/a.json', 'file:///cache')).toEqual({
      ok: true,
      uri: 'file:///cache/PdfText/a.json',
    });

    expect(assertDeletableCacheUri('file:///cache', 'file:///cache')).toEqual({
      ok: false,
      reason: 'root-target',
    });
    expect(assertDeletableCacheUri('file:///cache/', 'file:///cache')).toEqual({
      ok: false,
      reason: 'root-target',
    });
    expect(assertDeletableCacheUri('file:///documents/cherry.db', 'file:///cache')).toEqual({
      ok: false,
      reason: 'outside-root',
    });
    expect(assertDeletableCacheUri('file:///cache-other/tmp', 'file:///cache')).toEqual({
      ok: false,
      reason: 'outside-root',
    });
    expect(
      assertDeletableCacheUri('file:///cache/../documents/Data/Files', 'file:///cache'),
    ).toEqual({
      ok: false,
      reason: 'invalid-uri',
    });
    expect(
      assertDeletableCacheUri(
        'file:///cache/PdfText/escape',
        'file:///cache',
        'file:///documents/Data/Files',
      ),
    ).toEqual({
      ok: false,
      reason: 'symlink-escape',
    });
    expect(
      assertDeletableCacheUri('file:///cache/PdfText/rootlink', 'file:///cache', 'file:///cache'),
    ).toEqual({
      ok: false,
      reason: 'symlink-escape',
    });
    expect(assertDeletableCacheUri('file:///cache/PdfText/broken', 'file:///cache', null)).toEqual({
      ok: false,
      reason: 'symlink-escape',
    });
  });

  test('isUriHeldByActiveLease protects leased files, their parent directories, and descendants', () => {
    const active = ['file:///cache/app-updates/update.apk', 'file:///cache/RemoteAttachments/r1'];

    expect(isUriHeldByActiveLease('file:///cache/app-updates/update.apk', active)).toBe(true);
    expect(isUriHeldByActiveLease('file:///cache/app-updates', active)).toBe(true);
    expect(isUriHeldByActiveLease('file:///cache/RemoteAttachments/r1/a.png', active)).toBe(true);
    expect(isUriHeldByActiveLease('file:///cache/PdfText', active)).toBe(false);
    expect(isUriHeldByActiveLease('file:///cache/app-updates-old', active)).toBe(false);
  });
});
