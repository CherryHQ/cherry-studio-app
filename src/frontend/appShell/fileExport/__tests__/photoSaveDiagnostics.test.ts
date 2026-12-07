import { Platform } from 'react-native';

import {
  buildPhotoSaveFailureLog,
  classifyPhotoUri,
  normalizePhotoSaveUri,
  PhotoSaveError,
  sanitizeDiagnosticMessage,
} from '../photoSaveDiagnostics';

describe('photoSaveDiagnostics', () => {
  test('classifies photo URIs without exposing paths', () => {
    expect(classifyPhotoUri('')).toBe('empty');
    expect(classifyPhotoUri('   ')).toBe('empty');
    expect(classifyPhotoUri('file:///data/user/0/app/a.png')).toBe('file');
    expect(classifyPhotoUri('content://media/external/images/media/1')).toBe('content');
    expect(classifyPhotoUri('/data/user/0/app/a.png')).toBe('path');
    expect(classifyPhotoUri('https://example.com/a.png')).toBe('http');
    expect(classifyPhotoUri('data:image/png;base64,AAAA')).toBe('data');
    expect(classifyPhotoUri('ph://asset-id')).toBe('other');
    expect(classifyPhotoUri('//example.com/a.png')).toBe('other');
  });

  test('normalizes bare absolute paths to file:// URIs and rejects empty URIs', () => {
    expect(normalizePhotoSaveUri('/data/user/0/app/my painting.png')).toEqual({
      uri: 'file:///data/user/0/app/my%20painting.png',
      uriKind: 'path',
    });
    expect(normalizePhotoSaveUri('file:///managed/photo.png')).toEqual({
      uri: 'file:///managed/photo.png',
      uriKind: 'file',
    });
    expect(() => normalizePhotoSaveUri('  ')).toThrow(PhotoSaveError);
    expect(() => normalizePhotoSaveUri('')).toThrow(
      expect.objectContaining({ code: 'invalid-uri' }),
    );
  });

  test('redacts URIs and local filesystem paths while preserving prose and bounding length', () => {
    expect(
      sanitizeDiagnosticMessage(
        'open file:///data/user/0/app/u1/a.png and /var/mobile/Containers/Data/Application/id/a.png failed',
      ),
    ).toBe('open [redacted-uri] and [redacted-path] failed');
    expect(
      sanitizeDiagnosticMessage(
        'Cannot decode data:image/png;base64,iVBORw0KGgo= from content://provider/cache/img.png',
      ),
    ).toBe('Cannot decode [redacted-uri] from [redacted-uri]');
    expect(sanitizeDiagnosticMessage('read/write permission check returned null')).toBe(
      'read/write permission check returned null',
    );

    const longMessage = 'a'.repeat(400);
    const sanitized = sanitizeDiagnosticMessage(longMessage);
    expect(sanitized.length).toBe(240);
    expect(sanitized.endsWith('…')).toBe(true);
  });

  test('builds sanitized error and structured metadata from Error and non-Error throwables', () => {
    const raw = Object.assign(new Error('Failed for file:///data/user/0/app/secret.png'), {
      code: 'E_IO',
    });
    const result = buildPhotoSaveFailureLog(raw, {
      stage: 'create-asset',
      uriKind: 'file',
      imageCount: 2,
      imageIndex: 1,
    });
    expect(result.error.message).toBe('Failed for [redacted-uri]');
    expect(result.error.stack).not.toContain('secret.png');
    expect(result.metadata).toEqual({
      operation: 'saveToPhotos',
      stage: 'create-asset',
      platform: Platform.OS,
      platformVersion: Platform.Version,
      errorName: 'Error',
      errorMessage: 'Failed for [redacted-uri]',
      code: 'E_IO',
      uriKind: 'file',
      imageCount: 2,
      imageIndex: 1,
    });

    const nonError = buildPhotoSaveFailureLog('boom at /storage/emulated/0/DCIM/x.jpg', {
      stage: 'read',
    });
    expect(nonError.error.message).toBe('boom at [redacted-path]');
    expect(nonError.metadata).toMatchObject({
      operation: 'saveToPhotos',
      stage: 'read',
      errorName: 'string',
      errorMessage: 'boom at [redacted-path]',
    });
  });
});
