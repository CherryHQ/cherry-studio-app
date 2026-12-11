import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { DOMParser, type Element } from '@xmldom/xmldom';
import type { File } from 'expo-file-system';

import { hashLocalFile } from '@/backend/services/file/fileHash';
import { createHttpClient, isHttpError } from '@/backend/services/http';
import { BackupError, type CloudBackupEntry, type S3BackupConfig } from '@/shared/contracts/backup';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { isMobileBackupArchiveName } from './cloudBackupStorage';
import {
  decodePathSegment,
  downloadBackupArchive,
  mapHttpErrorToBackupError,
  mapStatusToBackupError,
  uploadBackupArchive,
} from './cloudBackupTransfer';
import type { RemoteBackupTransport } from './RemoteBackupTransport';

const S3_REQUEST_TIMEOUT_MS = 30_000;
const S3_MAX_LIST_RESPONSE_BYTES = 4 * 1024 * 1024;
const S3_MAX_LIST_PAGES = 10;
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const VIRTUAL_HOST_SUFFIXES = [
  'amazonaws.com',
  'aliyuncs.com',
  'myqcloud.com',
  'qiniucs.com',
  'volces.com',
] as const;

const utf8Encoder = new TextEncoder();

export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodePathSegments(segments: readonly string[]): string {
  if (segments.length === 0) return '/';
  return `/${segments.map(encodeRfc3986).join('/')}`;
}

function isIpOrLocalhost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost') return true;
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(lower)) return true;
  return lower.includes(':');
}

export function resolveS3EndpointTarget(
  endpoint: string,
  bucket: string,
): {
  origin: string;
  hostHeader: string;
  basePathSegments: string[];
  usePathStyle: boolean;
} {
  const parsed = new URL(endpoint);
  const lowerHostname = parsed.hostname.toLowerCase();
  const isWhitelistedHost = VIRTUAL_HOST_SUFFIXES.some(
    (suffix) => lowerHostname === suffix || lowerHostname.endsWith(`.${suffix}`),
  );
  const bucketPrefix = `${bucket.toLowerCase()}.`;
  const serviceHostname =
    isWhitelistedHost && lowerHostname.startsWith(bucketPrefix)
      ? parsed.hostname.slice(bucketPrefix.length)
      : parsed.hostname;
  const usePathStyle =
    isIpOrLocalhost(serviceHostname) || !isWhitelistedHost || bucket.includes('.');
  const basePathSegments = parsed.pathname.split('/').filter(Boolean).map(decodePathSegment);
  const targetHostname = usePathStyle ? serviceHostname : `${bucket}.${serviceHostname}`;
  const targetHostHeader = parsed.port ? `${targetHostname}:${parsed.port}` : targetHostname;
  const targetOrigin = `${parsed.protocol}//${targetHostHeader}`;

  return {
    origin: targetOrigin,
    hostHeader: targetHostHeader,
    basePathSegments,
    usePathStyle,
  };
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function canonicalQueryString(params: readonly (readonly [string, string])[]): string {
  if (params.length === 0) return '';
  return params
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)] as const)
    .sort(([aKey, aVal], [bKey, bVal]) => {
      if (aKey < bKey) return -1;
      if (aKey > bKey) return 1;
      if (aVal < bVal) return -1;
      if (aVal > bVal) return 1;
      return 0;
    })
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}

export function createSigV4Headers(params: {
  method: string;
  hostHeader: string;
  canonicalUri: string;
  query?: readonly (readonly [string, string])[];
  payloadHash: string;
  contentType?: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  now?: Date;
}): { headers: Record<string, string>; queryString: string } {
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());
  const queryString = canonicalQueryString(params.query ?? []);
  const signEntries: (readonly [string, string])[] = [
    ['host', params.hostHeader],
    ['x-amz-content-sha256', params.payloadHash],
    ['x-amz-date', amzDate],
  ];
  if (params.contentType) {
    signEntries.push(['content-type', params.contentType]);
  }
  signEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const canonicalHeaders = `${signEntries.map(([key, val]) => `${key}:${val.trim()}`).join('\n')}\n`;
  const signedHeaders = signEntries.map(([key]) => key).join(';');
  const canonicalRequest = [
    params.method.toUpperCase(),
    params.canonicalUri,
    queryString,
    canonicalHeaders,
    signedHeaders,
    params.payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256HexOfText(canonicalRequest)].join(
    '\n',
  );

  const kDate = hmac(
    sha256,
    utf8Encoder.encode(`AWS4${params.secretAccessKey}`),
    utf8Encoder.encode(dateStamp),
  );
  const kRegion = hmac(sha256, kDate, utf8Encoder.encode(params.region));
  const kService = hmac(sha256, kRegion, utf8Encoder.encode('s3'));
  const kSigning = hmac(sha256, kService, utf8Encoder.encode('aws4_request'));
  const signature = bytesToHex(hmac(sha256, kSigning, utf8Encoder.encode(stringToSign)));

  const headers: Record<string, string> = {
    'x-amz-date': amzDate,
    'x-amz-content-sha256': params.payloadHash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.contentType) {
    headers['Content-Type'] = params.contentType;
  }
  return { headers, queryString };
}

function localNameOf(element: { localName?: string | null; nodeName: string }): string {
  return (element.localName || element.nodeName.replace(/^[^:]*:/, '')).toLowerCase();
}

function firstChildElement(parent: Element, localName: string): Element | null {
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    if (localNameOf(element) === localName) return element;
  }
  return null;
}

function childElements(parent: Element, localName: string): Element[] {
  const result: Element[] = [];
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    if (localNameOf(element) === localName) result.push(element);
  }
  return result;
}

export function parseS3ListObjectsXml(
  xmlText: string,
  keyPrefix: string,
): {
  entries: CloudBackupEntry[];
  nextContinuationToken: string | null;
} {
  let document: ReturnType<DOMParser['parseFromString']>;
  try {
    document = new DOMParser({
      onError: () => {
        throw new Error('Invalid S3 XML response.');
      },
    }).parseFromString(xmlText, 'application/xml');
  } catch {
    throw new BackupError('cloud-network', 'Failed to parse S3 object list response.');
  }

  const root = document.documentElement;
  if (!root || localNameOf(root) !== 'listbucketresult') {
    throw new BackupError('cloud-network', 'Unexpected S3 list response root.');
  }

  const entries: CloudBackupEntry[] = [];
  for (const item of childElements(root, 'contents')) {
    const key = firstChildElement(item, 'key')?.textContent ?? '';
    if (!key) continue;
    if (keyPrefix && !key.startsWith(keyPrefix)) continue;
    const relative = keyPrefix ? key.slice(keyPrefix.length) : key;
    if (relative.includes('/') || !isMobileBackupArchiveName(relative)) continue;

    const rawModified = firstChildElement(item, 'lastmodified')?.textContent?.trim();
    const modifiedMs = rawModified ? Date.parse(rawModified) : Number.NaN;
    const modifiedAt = Number.isFinite(modifiedMs) ? new Date(modifiedMs).toISOString() : null;

    const rawSize = firstChildElement(item, 'size')?.textContent?.trim();
    const parsedSize = rawSize && /^\d+$/.test(rawSize) ? Number(rawSize) : Number.NaN;
    const size = Number.isSafeInteger(parsedSize) && parsedSize >= 0 ? parsedSize : null;

    entries.push({ name: relative, size, modifiedAt });
  }

  const isTruncated =
    firstChildElement(root, 'istruncated')?.textContent?.trim().toLowerCase() === 'true';
  const nextContinuationToken = isTruncated
    ? (firstChildElement(root, 'nextcontinuationtoken')?.textContent ?? null)
    : null;
  if (isTruncated && !nextContinuationToken) {
    throw new BackupError('cloud-network', 'S3 response omitted its continuation token.');
  }

  return { entries, nextContinuationToken };
}

export function createS3BackupTransport(config: S3BackupConfig): RemoteBackupTransport {
  const target = resolveS3EndpointTarget(config.endpoint, config.bucket);
  const bucketSegments = target.usePathStyle
    ? [...target.basePathSegments, config.bucket]
    : target.basePathSegments;
  const rootSegments = config.root ? config.root.split('/').filter(Boolean) : [];
  const keyPrefix = rootSegments.length > 0 ? `${rootSegments.join('/')}/` : '';
  const listPrefix = `${keyPrefix}cherry-mobile-`;
  const bucketUri = encodePathSegments(bucketSegments);

  const client = createHttpClient({
    baseUrl: target.origin,
    serviceName: 'backup-s3',
    timeoutMs: S3_REQUEST_TIMEOUT_MS,
  });

  const objectUri = (filename: string): string => {
    if (!isMobileBackupArchiveName(filename)) {
      throw new BackupError('invalid', 'Invalid backup filename.');
    }
    return encodePathSegments([...bucketSegments, ...rootSegments, filename]);
  };

  const sign = (options: {
    method: string;
    canonicalUri: string;
    query?: readonly (readonly [string, string])[];
    payloadHash?: string;
    contentType?: string;
  }) =>
    createSigV4Headers({
      method: options.method,
      hostHeader: target.hostHeader,
      canonicalUri: options.canonicalUri,
      query: options.query,
      payloadHash: options.payloadHash ?? EMPTY_SHA256,
      contentType: options.contentType,
      region: config.region,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    });

  const listPage = async (
    query: readonly (readonly [string, string])[],
    operation: 'test_connection' | 'list_backups',
    signal?: AbortSignal,
  ) => {
    const { headers, queryString } = sign({ method: 'GET', canonicalUri: bucketUri, query });
    try {
      const response = await client.request<string>({
        method: 'GET',
        path: `${bucketUri}?${queryString}`,
        headers,
        responseType: 'text',
        truncateResponse: true,
        maxResponseBytes: S3_MAX_LIST_RESPONSE_BYTES,
        credentials: 'omit',
        redirect: 'error',
        operation,
        signal,
      });
      if (response.truncated === true) throw new BackupError('cloud-network');
      return parseS3ListObjectsXml(response.data, keyPrefix);
    } catch (error) {
      throw mapHttpErrorToBackupError(error);
    }
  };

  const headObject = async (canonicalUri: string, signal: AbortSignal) => {
    const { headers } = sign({ method: 'HEAD', canonicalUri });
    try {
      const response = await client.request<unknown>({
        method: 'HEAD',
        path: canonicalUri,
        headers,
        credentials: 'omit',
        redirect: 'error',
        operation: 'probe_object',
        signal,
      });
      if (response.status !== 200) throw mapStatusToBackupError(response.status);
      return response.headers;
    } catch (error) {
      throw mapHttpErrorToBackupError(error);
    }
  };

  return {
    async testConnection(signal?: AbortSignal): Promise<void> {
      await listPage(
        [
          ['list-type', '2'],
          ['max-keys', '1'],
          ['prefix', listPrefix],
        ],
        'test_connection',
        signal,
      );
    },

    async listBackups(signal?: AbortSignal): Promise<CloudBackupEntry[]> {
      const allEntries = new Map<string, CloudBackupEntry>();
      let continuationToken: string | null = null;

      for (let page = 0; page < S3_MAX_LIST_PAGES; page += 1) {
        signal?.throwIfAborted();
        const query: (readonly [string, string])[] = [
          ['list-type', '2'],
          ['prefix', listPrefix],
        ];
        if (continuationToken) {
          query.push(['continuation-token', continuationToken]);
        }
        const parsed = await listPage(query, 'list_backups', signal);
        for (const entry of parsed.entries) {
          allEntries.set(entry.name, entry);
        }
        continuationToken = parsed.nextContinuationToken;
        if (continuationToken === null) break;
      }
      if (continuationToken !== null) throw new BackupError('cloud-network');

      return [...allEntries.values()].sort((a, b) => {
        const aTime = a.modifiedAt ? Date.parse(a.modifiedAt) : -1;
        const bTime = b.modifiedAt ? Date.parse(b.modifiedAt) : -1;
        if (aTime !== bTime) return bTime - aTime;
        return b.name.localeCompare(a.name);
      });
    },

    async uploadBackup(
      filename: string,
      file: File,
      signal: AbortSignal,
      onProgress: (bytesSent: number, totalBytes: number) => void,
    ): Promise<void> {
      const canonicalUri = objectUri(filename);
      await headObject(canonicalUri, signal).catch((error: unknown) => {
        if (!(error instanceof BackupError) || error.code !== 'cloud-not-found') throw error;
      });
      const payloadHash = await hashLocalFile(file.uri, signal);
      signal.throwIfAborted();
      const { headers } = sign({
        method: 'PUT',
        canonicalUri,
        payloadHash,
        contentType: 'application/zip',
      });
      await uploadBackupArchive({
        url: `${target.origin}${canonicalUri}`,
        file,
        headers,
        signal,
        onProgress,
      });
      const verifiedHeaders = await headObject(canonicalUri, signal).catch((error: unknown) => {
        if (error instanceof BackupError && error.code === 'cloud-not-found') {
          throw new BackupError('cloud-network');
        }
        throw error;
      });
      const length = verifiedHeaders['content-length'];
      if (length !== undefined && (!/^\d+$/.test(length) || Number(length) !== file.size)) {
        throw new BackupError('cloud-network');
      }
    },

    async downloadBackup(
      filename: string,
      destination: File,
      signal: AbortSignal,
      onProgress: (receivedBytes: number, totalBytes: number) => void,
      maxBytes?: number,
    ): Promise<void> {
      const canonicalUri = objectUri(filename);
      await headObject(canonicalUri, signal);
      const { headers } = sign({ method: 'GET', canonicalUri });
      await downloadBackupArchive({
        url: `${target.origin}${canonicalUri}`,
        destination,
        headers,
        maxBytes,
        signal,
        onProgress,
      });
    },

    async deleteBackup(filename: string, signal?: AbortSignal): Promise<void> {
      const canonicalUri = objectUri(filename);
      const { headers } = sign({ method: 'DELETE', canonicalUri });
      try {
        await client.request<unknown>({
          method: 'DELETE',
          path: canonicalUri,
          headers,
          credentials: 'omit',
          redirect: 'error',
          operation: 'delete_backup',
          signal,
        });
      } catch (error) {
        if (isHttpError(error) && error.status === 404) {
          return;
        }
        throw mapHttpErrorToBackupError(error);
      }
    },
  };
}
