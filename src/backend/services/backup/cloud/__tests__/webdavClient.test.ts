import type { File } from 'expo-file-system';

import { createHttpClient, HttpError } from '@/backend/services/http';

import { downloadBackupArchive, uploadBackupArchive } from '../cloudBackupTransfer';
import { createWebDavBackupTransport, parseWebDavPropfindXml } from '../webdavClient';

const mockRequest = jest.fn();

jest.mock('@/backend/services/http', () => {
  const actual =
    jest.requireActual<typeof import('@/backend/services/http')>('@/backend/services/http');
  return {
    ...actual,
    createHttpClient: jest.fn(() => ({ request: mockRequest })),
  };
});

jest.mock('../cloudBackupTransfer', () => {
  const actual =
    jest.requireActual<typeof import('../cloudBackupTransfer')>('../cloudBackupTransfer');
  return {
    ...actual,
    uploadBackupArchive: jest.fn(async () => {}),
    downloadBackupArchive: jest.fn(async () => {}),
  };
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('webdavClient', () => {
  test('parses namespaced WebDAV XML, filters non-mobile/collections/404 propstats, and sorts newest first', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <D:multistatus xmlns:D="DAV:">
        <D:response>
          <D:href>/dav/cherry-mobile/</D:href>
          <D:propstat>
            <D:prop>
              <D:resourcetype><D:collection/></D:resourcetype>
            </D:prop>
            <D:status>HTTP/1.1 200 OK</D:status>
          </D:propstat>
        </D:response>
        <D:response>
          <D:href>/dav/cherry-mobile/cherry-studio.20261209.mac.zip</D:href>
          <D:propstat>
            <D:prop>
              <D:resourcetype/>
              <D:getcontentlength>1024</D:getcontentlength>
              <D:getlastmodified>Wed, 09 Dec 2026 10:00:00 GMT</D:getlastmodified>
            </D:prop>
            <D:status>HTTP/1.1 200 OK</D:status>
          </D:propstat>
        </D:response>
        <D:response>
          <D:href>/dav/cherry-mobile/cherry-mobile-2026-12-08T10-00-00-000Z-aaaa1111.zip</D:href>
          <D:propstat>
            <D:prop>
              <D:resourcetype/>
              <D:getcontentlength>2048</D:getcontentlength>
              <D:getlastmodified>Tue, 08 Dec 2026 10:00:00 GMT</D:getlastmodified>
            </D:prop>
            <D:status>HTTP/1.1 200 OK</D:status>
          </D:propstat>
          <D:propstat>
            <D:prop><D:displayname>ignored.zip</D:displayname></D:prop>
            <D:status>HTTP/1.1 404 Not Found</D:status>
          </D:propstat>
        </D:response>
        <D:response>
          <D:href>https://dav.jianguoyun.com/dav/cherry-mobile/cherry-mobile-2026-12-09T11-00-00-000Z-bbbb2222.zip</D:href>
          <D:propstat>
            <D:prop>
              <D:resourcetype/>
              <D:getcontentlength>4096</D:getcontentlength>
              <D:getlastmodified>Wed, 09 Dec 2026 11:00:00 GMT</D:getlastmodified>
            </D:prop>
            <D:status>HTTP/1.1 200 OK</D:status>
          </D:propstat>
        </D:response>
      </D:multistatus>`;

    const entries = parseWebDavPropfindXml(xml, '/dav/cherry-mobile');
    expect(entries).toEqual([
      {
        name: 'cherry-mobile-2026-12-09T11-00-00-000Z-bbbb2222.zip',
        size: 4096,
        modifiedAt: '2026-12-09T11:00:00.000Z',
      },
      {
        name: 'cherry-mobile-2026-12-08T10-00-00-000Z-aaaa1111.zip',
        size: 2048,
        modifiedAt: '2026-12-08T10:00:00.000Z',
      },
    ]);
  });

  test('tests connection, lists 404 as empty, and maps 401 to cloud-auth', async () => {
    const transport = createWebDavBackupTransport({
      url: 'https://dav.jianguoyun.com/dav',
      username: 'user@example.com',
      password: '密码123',
      path: '/cherry-mobile',
    });

    expect(createHttpClient).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'https://dav.jianguoyun.com' }),
    );

    mockRequest.mockResolvedValueOnce({
      status: 207,
      data: '<multistatus xmlns="DAV:"/>',
      headers: {},
    });
    await expect(transport.testConnection()).resolves.toBeUndefined();
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'PROPFIND',
        path: '/dav',
        headers: expect.objectContaining({
          Depth: '0',
          Authorization: expect.stringMatching(/^Basic /),
        }),
      }),
    );

    mockRequest.mockRejectedValueOnce(new HttpError('Not found', { kind: 'http', status: 404 }));
    await expect(transport.listBackups()).resolves.toEqual([]);

    mockRequest.mockRejectedValueOnce(new HttpError('Unauthorized', { kind: 'http', status: 401 }));
    await expect(transport.testConnection()).rejects.toMatchObject({ code: 'cloud-auth' });
  });

  test('creates nested missing directories on upload, ignores MKCOL 405, and delegates transfer', async () => {
    const transport = createWebDavBackupTransport({
      url: 'https://dav.jianguoyun.com/dav',
      username: '',
      password: '',
      path: '/apps/cherry-mobile',
    });

    mockRequest
      .mockRejectedValueOnce(new HttpError('Missing', { kind: 'http', status: 404 }))
      .mockRejectedValueOnce(new HttpError('Exists', { kind: 'http', status: 405 }))
      .mockResolvedValueOnce({ status: 201, data: '', headers: {} });

    const signal = new AbortController().signal;
    const file = { uri: 'file:///cache/cherry-mobile-1.zip', size: 512 } as File;
    const onProgress = jest.fn();

    await transport.uploadBackup('cherry-mobile-1.zip', file, signal, onProgress);

    expect(mockRequest).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ method: 'PROPFIND', path: '/dav/apps/cherry-mobile' }),
    );
    expect(mockRequest).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ method: 'MKCOL', path: '/dav/apps' }),
    );
    expect(mockRequest).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ method: 'MKCOL', path: '/dav/apps/cherry-mobile' }),
    );
    expect(uploadBackupArchive).toHaveBeenCalledWith({
      url: 'https://dav.jianguoyun.com/dav/apps/cherry-mobile/cherry-mobile-1.zip',
      file,
      headers: { 'Content-Type': 'application/zip' },
      signal,
      onProgress,
    });
  });

  test('downloads and deletes backups, ignoring 404 on delete', async () => {
    const transport = createWebDavBackupTransport({
      url: 'http://nas.local:5005',
      username: 'alice',
      password: 'secret',
      path: '/cherry-mobile',
    });

    const signal = new AbortController().signal;
    const dest = { uri: 'file:///cache/cherry-mobile-1.zip' } as File;
    const onProgress = jest.fn();

    await transport.downloadBackup('cherry-mobile-1.zip', dest, signal, onProgress);
    expect(downloadBackupArchive).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'http://nas.local:5005/cherry-mobile/cherry-mobile-1.zip',
        destination: dest,
        headers: { Authorization: 'Basic YWxpY2U6c2VjcmV0' },
      }),
    );

    mockRequest.mockRejectedValueOnce(new HttpError('Not found', { kind: 'http', status: 404 }));
    await expect(transport.deleteBackup('cherry-mobile-1.zip')).resolves.toBeUndefined();
  });
});
