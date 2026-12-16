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
  mockRequest.mockReset();
});

afterEach(() => {
  for (const [request] of mockRequest.mock.calls) {
    expect(request).toMatchObject({ redirect: 'error', credentials: 'omit' });
    if (request.method === 'PROPFIND') {
      expect(request).toMatchObject({
        responseType: 'text',
        truncateResponse: true,
        maxResponseBytes: 8 * 1024 * 1024,
      });
    }
  }
});

const origin = 'https://dav.jianguoyun.com';
const config = { url: `${origin}/dav`, username: '', password: '', path: '/cherry-mobile' };
const filename = 'cherry-mobile-1.zip';
const file = { uri: 'file:///cache/cherry-mobile-1.zip', size: 512 } as File;

function propfindEntry(href: string, properties: string, status = 200): string {
  return `<response><href>${href}</href><propstat><prop>${properties}</prop>
    <status>HTTP/1.1 ${status} Test</status></propstat></response>`;
}

function propfindResponse(href: string, properties: string, status = 200) {
  return {
    status: 207,
    data: `<multistatus xmlns="DAV:">${propfindEntry(href, properties, status)}</multistatus>`,
    headers: {},
  };
}

const collection = '<resourcetype><collection/></resourcetype>';
const regularFile = '<resourcetype/>';
const targetPath = `/dav/cherry-mobile/${filename}`;

function httpFailure(status: number) {
  return new HttpError('WebDAV request failed', { kind: 'http', status });
}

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

    const entries = parseWebDavPropfindXml(xml, origin, '/dav/cherry-mobile');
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

    mockRequest.mockResolvedValueOnce(propfindResponse('/dav/', collection));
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

  test('re-probes an existing MKCOL segment and verifies the upload on the original target', async () => {
    const transport = createWebDavBackupTransport({
      url: 'https://dav.jianguoyun.com/dav',
      username: '',
      password: '',
      path: '/apps/cherry-mobile',
    });

    mockRequest
      .mockResolvedValueOnce(propfindResponse('/dav/apps/cherry-mobile', '', 404))
      .mockRejectedValueOnce(httpFailure(405))
      .mockResolvedValueOnce(propfindResponse('/dav/apps/', collection))
      .mockResolvedValueOnce({ status: 201, data: '', headers: {} })
      .mockRejectedValueOnce(httpFailure(404))
      .mockResolvedValueOnce(
        propfindResponse(
          `/dav/apps/cherry-mobile/${filename}`,
          `${regularFile}<getcontentlength>512</getcontentlength>`,
        ),
      );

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
      expect.objectContaining({
        method: 'PROPFIND',
        path: '/dav/apps',
        headers: expect.objectContaining({ Depth: '0' }),
      }),
    );
    expect(mockRequest).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({ method: 'MKCOL', path: '/dav/apps/cherry-mobile' }),
    );
    for (const call of [5, 6]) {
      expect(mockRequest).toHaveBeenNthCalledWith(
        call,
        expect.objectContaining({
          method: 'PROPFIND',
          path: `/dav/apps/cherry-mobile/${filename}`,
          headers: expect.objectContaining({ Depth: '0' }),
        }),
      );
    }
    const uploadOrder = jest.mocked(uploadBackupArchive).mock.invocationCallOrder[0];
    expect(mockRequest.mock.invocationCallOrder[4]).toBeLessThan(uploadOrder);
    expect(mockRequest.mock.invocationCallOrder[5]).toBeGreaterThan(uploadOrder);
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

    mockRequest.mockResolvedValueOnce({ status: 200, headers: {}, data: '' });
    await transport.downloadBackup('cherry-mobile-1.zip', dest, signal, onProgress, 4096);
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'HEAD',
        path: '/cherry-mobile/cherry-mobile-1.zip',
      }),
    );
    expect(downloadBackupArchive).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'http://nas.local:5005/cherry-mobile/cherry-mobile-1.zip',
        destination: dest,
        maxBytes: 4096,
        headers: { Authorization: 'Basic YWxpY2U6c2VjcmV0' },
      }),
    );

    mockRequest.mockRejectedValueOnce(new HttpError('Not found', { kind: 'http', status: 404 }));
    await expect(transport.deleteBackup('cherry-mobile-1.zip')).resolves.toBeUndefined();
  });

  test('uses the decoded base path and only lists direct children of the expected origin and directory', async () => {
    const dir = '/Team%20Files/cherry-mobile';
    const entries = [
      `${origin}/Team%20Files/%63herry-mobile/cherry-mobile-ok.zip`,
      'https://elsewhere.example/Team%20Files/cherry-mobile/cherry-mobile-origin.zip',
      `//elsewhere.example${dir}/cherry-mobile-authority.zip`,
      `${dir}/cherry-mobile-query.zip?download=1`,
      `${dir}/cherry-mobile-hash.zip#zip`,
      `${dir}/nested/cherry-mobile-nested.zip`,
      `${dir}//cherry-mobile-duplicate-slash.zip`,
      `${dir}/cherry-mobile-encoded%2Fslash.zip`,
      `${dir}/cherry-mobile-trailing-slash.zip/`,
      `${dir}-other/cherry-mobile-sibling.zip`,
    ].map((href) => propfindEntry(href, regularFile));
    mockRequest.mockResolvedValueOnce({
      status: 207,
      headers: {},
      data: `<multistatus xmlns="DAV:">${entries.join('')}</multistatus>`,
    });
    const transport = createWebDavBackupTransport({ ...config, url: `${origin}/Team%20Files` });
    await expect(transport.listBackups()).resolves.toEqual([
      { name: 'cherry-mobile-ok.zip', size: null, modifiedAt: null },
    ]);
    expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({ path: dir }));
  });

  test.each([
    [401, 'cloud-auth'],
    [403, 'cloud-auth'],
    [404, 'cloud-not-found'],
    [200, 'cloud-config'],
  ])('checks the matching directory propstat (inner %s)', async (status, code) => {
    mockRequest.mockResolvedValueOnce(propfindResponse('/dav', regularFile, status));
    await expect(createWebDavBackupTransport(config).testConnection()).rejects.toMatchObject({
      code,
    });
  });

  test('rejects connection responses without a matching collection even if another is listed', async () => {
    mockRequest.mockResolvedValueOnce(propfindResponse('/different', collection));
    await expect(createWebDavBackupTransport(config).testConnection()).rejects.toMatchObject({
      code: 'cloud-network',
    });
  });

  test('rejects a non-collection after MKCOL returns 405', async () => {
    const transport = createWebDavBackupTransport({ ...config, path: '/one/two' });
    mockRequest
      .mockRejectedValueOnce(httpFailure(404))
      .mockRejectedValueOnce(httpFailure(405))
      .mockResolvedValueOnce(propfindResponse('/dav/one', regularFile));
    await expect(
      transport.uploadBackup(filename, file, new AbortController().signal, jest.fn()),
    ).rejects.toMatchObject({ code: 'cloud-config' });
    expect(uploadBackupArchive).not.toHaveBeenCalled();
    expect(mockRequest).toHaveBeenCalledTimes(3);
  });

  test('rejects redirect responses before starting native upload or download', async () => {
    const transport = createWebDavBackupTransport(config);
    const signal = new AbortController().signal;
    mockRequest
      .mockResolvedValueOnce(propfindResponse('/dav/cherry-mobile', collection))
      .mockRejectedValueOnce(httpFailure(307))
      .mockRejectedValueOnce(httpFailure(302));

    await expect(transport.uploadBackup(filename, file, signal, jest.fn())).rejects.toMatchObject({
      code: 'cloud-network',
    });
    await expect(transport.downloadBackup(filename, file, signal, jest.fn())).rejects.toMatchObject(
      {
        code: 'cloud-network',
      },
    );
    expect(uploadBackupArchive).not.toHaveBeenCalled();
    expect(downloadBackupArchive).not.toHaveBeenCalled();
  });

  test.each([
    ['missing', propfindResponse(targetPath, '', 404)],
    ['collection', propfindResponse(targetPath, collection)],
    [
      'length mismatch',
      propfindResponse(targetPath, `${regularFile}<getcontentlength>99</getcontentlength>`),
    ],
    ['truncated', { ...propfindResponse(targetPath, regularFile), truncated: true }],
  ])('fails upload verification for a %s target response', async (_case, verification) => {
    mockRequest
      .mockResolvedValueOnce(propfindResponse('/dav/cherry-mobile', collection))
      .mockResolvedValueOnce({ status: 200, data: '', headers: {} })
      .mockResolvedValueOnce(verification);
    await expect(
      createWebDavBackupTransport(config).uploadBackup(
        filename,
        file,
        new AbortController().signal,
        jest.fn(),
      ),
    ).rejects.toMatchObject({ code: 'cloud-network' });
    expect(uploadBackupArchive).toHaveBeenCalledTimes(1);
  });

  test('uses a depth-zero file probe when HEAD returns 405', async () => {
    mockRequest
      .mockRejectedValueOnce(httpFailure(405))
      .mockResolvedValueOnce(propfindResponse(targetPath, regularFile));
    await createWebDavBackupTransport(config).downloadBackup(
      filename,
      file,
      new AbortController().signal,
      jest.fn(),
    );
    expect(mockRequest).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        method: 'PROPFIND',
        path: targetPath,
        headers: expect.objectContaining({ Depth: '0' }),
      }),
    );
    expect(mockRequest.mock.invocationCallOrder[1]).toBeLessThan(
      jest.mocked(downloadBackupArchive).mock.invocationCallOrder[0],
    );
  });

  test('rejects truncated XML for both connection and listing even when the prefix is valid', async () => {
    const transport = createWebDavBackupTransport(config);
    mockRequest
      .mockResolvedValueOnce({ ...propfindResponse('/dav', collection), truncated: true })
      .mockResolvedValueOnce({ ...propfindResponse(targetPath, regularFile), truncated: true });
    await expect(transport.testConnection()).rejects.toMatchObject({ code: 'cloud-network' });
    await expect(transport.listBackups()).rejects.toMatchObject({ code: 'cloud-network' });
  });
});
