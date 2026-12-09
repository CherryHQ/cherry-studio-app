import type { File } from 'expo-file-system';

import { hashLocalFile } from '@/backend/services/file/fileHash';
import { createHttpClient, HttpError } from '@/backend/services/http';

import { downloadBackupArchive, uploadBackupArchive } from '../cloudBackupTransfer';
import {
  createS3BackupTransport,
  createSigV4Headers,
  parseS3ListObjectsXml,
  resolveS3EndpointTarget,
} from '../s3Client';

const mockRequest = jest.fn();

jest.mock('@/backend/services/http', () => {
  const actual =
    jest.requireActual<typeof import('@/backend/services/http')>('@/backend/services/http');
  return {
    ...actual,
    createHttpClient: jest.fn(() => ({ request: mockRequest })),
  };
});

jest.mock('@/backend/services/file/fileHash', () => ({
  hashLocalFile: jest.fn(async () => 'b'.repeat(64)),
}));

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
    if (request.method === 'GET') {
      expect(request).toMatchObject({
        responseType: 'text',
        truncateResponse: true,
        maxResponseBytes: 4 * 1024 * 1024,
      });
    }
  }
});

const config = {
  endpoint: 'http://127.0.0.1:9000',
  region: 'us-east-1',
  bucket: 'my-bucket',
  accessKeyId: 'ak',
  secretAccessKey: 'sk',
  root: 'cherry-mobile',
};
const filename = 'cherry-mobile-2.zip';
const file = { uri: 'file:///cache/cherry-mobile-2.zip', size: 200 } as File;
const objectPath = `/my-bucket/cherry-mobile/${filename}`;
const listResponse = { status: 200, data: '<ListBucketResult/>', headers: {} };

function httpFailure(status: number) {
  return new HttpError('S3 request failed', { kind: 'http', status });
}

describe('s3Client', () => {
  test('resolves virtual-host vs path-style endpoints accurately', () => {
    expect(resolveS3EndpointTarget('https://oss-cn-hangzhou.aliyuncs.com', 'my-bucket')).toEqual({
      origin: 'https://my-bucket.oss-cn-hangzhou.aliyuncs.com',
      hostHeader: 'my-bucket.oss-cn-hangzhou.aliyuncs.com',
      basePathSegments: [],
      usePathStyle: false,
    });

    // Strips redundant bucket prefix when user pasted bucket-prefixed endpoint.
    expect(
      resolveS3EndpointTarget('https://my-bucket.oss-cn-hangzhou.aliyuncs.com', 'my-bucket'),
    ).toEqual({
      origin: 'https://my-bucket.oss-cn-hangzhou.aliyuncs.com',
      hostHeader: 'my-bucket.oss-cn-hangzhou.aliyuncs.com',
      basePathSegments: [],
      usePathStyle: false,
    });

    expect(resolveS3EndpointTarget('https://12345.r2.cloudflarestorage.com', 'my-bucket')).toEqual({
      origin: 'https://12345.r2.cloudflarestorage.com',
      hostHeader: '12345.r2.cloudflarestorage.com',
      basePathSegments: [],
      usePathStyle: true,
    });

    expect(resolveS3EndpointTarget('http://192.168.1.5:9000', 'my-bucket')).toEqual({
      origin: 'http://192.168.1.5:9000',
      hostHeader: '192.168.1.5:9000',
      basePathSegments: [],
      usePathStyle: true,
    });

    expect(
      resolveS3EndpointTarget('https://s3.us-east-1.amazonaws.com', 'dotted.bucket'),
    ).toMatchObject({ usePathStyle: true });
    expect(
      resolveS3EndpointTarget('https://daily.backup.s3.us-west-2.amazonaws.com', 'daily.backup'),
    ).toEqual({
      origin: 'https://s3.us-west-2.amazonaws.com',
      hostHeader: 's3.us-west-2.amazonaws.com',
      basePathSegments: [],
      usePathStyle: true,
    });
    expect(
      resolveS3EndpointTarget('https://daily.backup.example.com', 'daily.backup').hostHeader,
    ).toBe('daily.backup.example.com');
  });

  test('computes deterministic AWS SigV4 Authorization headers and canonical query', () => {
    const signed = createSigV4Headers({
      method: 'GET',
      hostHeader: 'examplebucket.s3.amazonaws.com',
      canonicalUri: '/',
      query: [
        ['prefix', 'cherry-mobile/cherry-mobile-'],
        ['list-type', '2'],
      ],
      payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      region: 'us-east-1',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      now: new Date('2026-12-09T00:00:00.000Z'),
    });

    expect(signed.queryString).toBe('list-type=2&prefix=cherry-mobile%2Fcherry-mobile-');
    expect(signed.headers['x-amz-date']).toBe('20261209T000000Z');
    expect(signed.headers.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20261209\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
  });

  test('parses paginated S3 ListObjectsV2 XML and filters only direct mobile zips', () => {
    const page1 = `<?xml version="1.0" encoding="UTF-8"?>
      <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
        <IsTruncated>true</IsTruncated>
        <NextContinuationToken>tok+1/=</NextContinuationToken>
        <Contents>
          <Key>cherry-mobile/cherry-studio.2026.zip</Key>
          <LastModified>2026-12-09T12:00:00.000Z</LastModified>
          <Size>100</Size>
        </Contents>
        <Contents>
          <Key>cherry-mobile/nested/cherry-mobile-1.zip</Key>
          <LastModified>2026-12-09T12:00:00.000Z</LastModified>
          <Size>100</Size>
        </Contents>
        <Contents><Key> cherry-mobile/cherry-mobile-leading.zip</Key></Contents>
        <Contents><Key>cherry-mobile/cherry-mobile-trailing.zip </Key></Contents>
        <Contents>
          <Key>cherry-mobile/cherry-mobile-2026-12-08T10-00-00-000Z-aaaa1111.zip</Key>
          <LastModified>2026-12-08T10:00:00.000Z</LastModified>
          <Size>2048</Size>
        </Contents>
      </ListBucketResult>`;

    const parsed = parseS3ListObjectsXml(page1, 'cherry-mobile/');
    expect(parsed.nextContinuationToken).toBe('tok+1/=');
    expect(parsed.entries).toEqual([
      {
        name: 'cherry-mobile-2026-12-08T10-00-00-000Z-aaaa1111.zip',
        size: 2048,
        modifiedAt: '2026-12-08T10:00:00.000Z',
      },
    ]);
  });

  test('supports testConnection, paginated listBackups, signed upload/download, and 404-safe delete', async () => {
    const transport = createS3BackupTransport({
      endpoint: 'http://127.0.0.1:9000',
      region: 'us-east-1',
      bucket: 'my-bucket',
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      root: 'cherry-mobile',
    });

    expect(createHttpClient).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'http://127.0.0.1:9000' }),
    );

    mockRequest.mockResolvedValueOnce(listResponse);
    await expect(transport.testConnection()).resolves.toBeUndefined();
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/my-bucket?list-type=2&max-keys=1&prefix=cherry-mobile%2Fcherry-mobile-',
        headers: expect.objectContaining({
          Authorization: expect.stringMatching(/^AWS4-HMAC-SHA256 /),
        }),
      }),
    );

    mockRequest
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `<ListBucketResult>
          <IsTruncated>true</IsTruncated>
          <NextContinuationToken>page2</NextContinuationToken>
          <Contents>
            <Key>cherry-mobile/cherry-mobile-2026-12-08T00-00-00-000Z-11111111.zip</Key>
            <LastModified>2026-12-08T00:00:00.000Z</LastModified>
            <Size>100</Size>
          </Contents>
        </ListBucketResult>`,
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `<ListBucketResult>
          <IsTruncated>false</IsTruncated>
          <Contents>
            <Key>cherry-mobile/cherry-mobile-2026-12-09T00-00-00-000Z-22222222.zip</Key>
            <LastModified>2026-12-09T00:00:00.000Z</LastModified>
            <Size>200</Size>
          </Contents>
        </ListBucketResult>`,
      });

    const listed = await transport.listBackups();
    expect(listed.map((entry) => entry.name)).toEqual([
      'cherry-mobile-2026-12-09T00-00-00-000Z-22222222.zip',
      'cherry-mobile-2026-12-08T00-00-00-000Z-11111111.zip',
    ]);

    const signal = new AbortController().signal;
    const onProgress = jest.fn();
    mockRequest
      .mockRejectedValueOnce(httpFailure(404))
      .mockResolvedValueOnce({ status: 200, headers: { 'content-length': '200' } });
    await transport.uploadBackup(filename, file, signal, onProgress);
    for (const call of [4, 5]) {
      expect(mockRequest).toHaveBeenNthCalledWith(
        call,
        expect.objectContaining({
          method: 'HEAD',
          path: objectPath,
          headers: expect.objectContaining({
            Authorization: expect.stringMatching(/^AWS4-HMAC-SHA256 /),
          }),
        }),
      );
    }
    const uploadOrder = jest.mocked(uploadBackupArchive).mock.invocationCallOrder[0];
    expect(mockRequest.mock.invocationCallOrder[3]).toBeLessThan(uploadOrder);
    expect(mockRequest.mock.invocationCallOrder[4]).toBeGreaterThan(uploadOrder);
    expect(hashLocalFile).toHaveBeenCalledWith(file.uri, signal);
    expect(uploadBackupArchive).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'http://127.0.0.1:9000/my-bucket/cherry-mobile/cherry-mobile-2.zip',
        headers: expect.objectContaining({
          'Content-Type': 'application/zip',
          'x-amz-content-sha256': 'b'.repeat(64),
          Authorization: expect.stringMatching(/^AWS4-HMAC-SHA256 /),
        }),
      }),
    );

    const dest = { uri: 'file:///cache/dl.zip' } as File;
    mockRequest.mockResolvedValueOnce({ status: 200, headers: {} });
    await transport.downloadBackup(filename, dest, signal, onProgress, 1024);
    expect(mockRequest).toHaveBeenNthCalledWith(
      6,
      expect.objectContaining({ method: 'HEAD', path: objectPath }),
    );
    expect(mockRequest.mock.invocationCallOrder[5]).toBeLessThan(
      jest.mocked(downloadBackupArchive).mock.invocationCallOrder[0],
    );
    expect(downloadBackupArchive).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'http://127.0.0.1:9000/my-bucket/cherry-mobile/cherry-mobile-2.zip',
        destination: dest,
        maxBytes: 1024,
      }),
    );

    mockRequest.mockRejectedValueOnce(new HttpError('Not found', { kind: 'http', status: 404 }));
    await expect(transport.deleteBackup('cherry-mobile-2.zip')).resolves.toBeUndefined();
  });

  test('signs and requests the same single-encoded path for a custom endpoint', async () => {
    const transport = createS3BackupTransport({
      ...config,
      endpoint: 'https://s3.example.com/Team%20Files',
      root: '',
    });
    mockRequest.mockResolvedValueOnce(listResponse);
    await transport.testConnection();

    const canonicalUri = '/Team%20Files/my-bucket';
    const query = [
      ['list-type', '2'],
      ['max-keys', '1'],
      ['prefix', 'cherry-mobile-'],
    ] as const;
    const request = mockRequest.mock.calls[0][0];
    const amzDate = request.headers['x-amz-date'];
    const now = new Date(
      `${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`,
    );
    const { headers, queryString } = createSigV4Headers({
      ...config,
      method: 'GET',
      hostHeader: 's3.example.com',
      canonicalUri,
      query,
      now,
      payloadHash: request.headers['x-amz-content-sha256'],
    });
    expect(request.path).toBe(`${canonicalUri}?${queryString}`);
    expect(request.headers.Authorization).toBe(headers.Authorization);
  });

  test.each(['', '<NextContinuationToken/>'])(
    'rejects truncated pages without a token (%s)',
    (token) => {
      const xml = `<ListBucketResult><IsTruncated>true</IsTruncated>${token}</ListBucketResult>`;
      expect(() => parseS3ListObjectsXml(xml, '')).toThrow(
        expect.objectContaining({ code: 'cloud-network' }),
      );
    },
  );

  test('rejects an incomplete listing at the page limit', async () => {
    mockRequest.mockResolvedValue({
      ...listResponse,
      data: '<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>next</NextContinuationToken></ListBucketResult>',
    });
    await expect(createS3BackupTransport(config).listBackups()).rejects.toMatchObject({
      code: 'cloud-network',
    });
    expect(mockRequest).toHaveBeenCalledTimes(10);
  });

  test('rejects non-list and truncated XML for the connection test and listing', async () => {
    const transport = createS3BackupTransport(config);
    mockRequest
      .mockResolvedValueOnce({ ...listResponse, data: '<html/>' })
      .mockResolvedValueOnce({ ...listResponse, truncated: true })
      .mockResolvedValueOnce({ ...listResponse, truncated: true });
    await expect(transport.testConnection()).rejects.toMatchObject({ code: 'cloud-network' });
    await expect(transport.testConnection()).rejects.toMatchObject({ code: 'cloud-network' });
    await expect(transport.listBackups()).rejects.toMatchObject({ code: 'cloud-network' });
  });

  test('rejects redirects and missing download targets before transferring files', async () => {
    const transport = createS3BackupTransport(config);
    const signal = new AbortController().signal;
    mockRequest
      .mockRejectedValueOnce(httpFailure(307))
      .mockRejectedValueOnce(httpFailure(302))
      .mockRejectedValueOnce(httpFailure(404));
    await expect(transport.uploadBackup(filename, file, signal, jest.fn())).rejects.toMatchObject({
      code: 'cloud-network',
    });
    await expect(transport.downloadBackup(filename, file, signal, jest.fn())).rejects.toMatchObject(
      {
        code: 'cloud-network',
      },
    );
    await expect(transport.downloadBackup(filename, file, signal, jest.fn())).rejects.toMatchObject(
      {
        code: 'cloud-not-found',
      },
    );
    expect(uploadBackupArchive).not.toHaveBeenCalled();
    expect(downloadBackupArchive).not.toHaveBeenCalled();
  });

  test.each([
    [{ status: 200, headers: { 'content-length': '201' } }, 'mismatched length'],
    [{ status: 200, headers: { 'content-length': 'bad' } }, 'invalid length'],
    [{ status: 404, headers: {} }, 'missing target'],
  ])('rejects upload verification with %j (%s)', async (verification, _case) => {
    mockRequest
      .mockResolvedValueOnce({ status: 200, headers: {} })
      .mockResolvedValueOnce(verification);
    await expect(
      createS3BackupTransport(config).uploadBackup(
        filename,
        file,
        new AbortController().signal,
        jest.fn(),
      ),
    ).rejects.toMatchObject({ code: 'cloud-network' });
    expect(uploadBackupArchive).toHaveBeenCalledTimes(1);
  });
});
