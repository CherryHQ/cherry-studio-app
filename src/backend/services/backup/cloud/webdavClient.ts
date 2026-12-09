import { DOMParser, type Element } from '@xmldom/xmldom';
import { fromByteArray } from 'base64-js';
import type { File } from 'expo-file-system';

import { createHttpClient, isHttpError } from '@/backend/services/http';
import {
  BackupError,
  type CloudBackupEntry,
  type WebDavBackupConfig,
} from '@/shared/contracts/backup';

import { isMobileBackupArchiveName } from './cloudBackupStorage';
import {
  decodePathSegment,
  downloadBackupArchive,
  mapHttpErrorToBackupError,
  mapStatusToBackupError,
  uploadBackupArchive,
} from './cloudBackupTransfer';
import type { RemoteBackupTransport } from './RemoteBackupTransport';

const WEBDAV_REQUEST_TIMEOUT_MS = 30_000;
const WEBDAV_MAX_PROPFIND_BYTES = 8 * 1024 * 1024;
const PROPFIND_ALL_BODY = `<?xml version="1.0" encoding="utf-8"?>
<propfind xmlns="DAV:">
  <prop>
    <resourcetype/>
    <getlastmodified/>
    <getcontentlength/>
  </prop>
</propfind>`;
const PROPFIND_PROBE_BODY = `<?xml version="1.0" encoding="utf-8"?>
<propfind xmlns="DAV:">
  <prop>
    <resourcetype/>
    <getcontentlength/>
  </prop>
</propfind>`;

function buildAuthHeaders(username: string, password: string): Record<string, string> {
  if (!username && !password) return {};
  const token = fromByteArray(new TextEncoder().encode(`${username}:${password}`));
  return { Authorization: `Basic ${token}` };
}

function encodePathSegments(segments: readonly string[]): string {
  if (segments.length === 0) return '/';
  return `/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
}

function localNameOf(element: { localName?: string | null; nodeName: string }): string {
  return (element.localName || element.nodeName.replace(/^[^:]*:/, '')).toLowerCase();
}

function childElements(parent: Element, localName: string): Element[] {
  const result: Element[] = [];
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    if (localNameOf(element) === localName) {
      result.push(element);
    }
  }
  return result;
}

function firstChildElement(parent: Element, localName: string): Element | null {
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    if (localNameOf(element) === localName) {
      return element;
    }
  }
  return null;
}

function normalizeModifiedAt(value: string | null): string | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function normalizeSize(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function responseHrefPath(response: Element, origin: string): string | null {
  const href = firstChildElement(response, 'href')?.textContent?.trim();
  if (!href) return null;
  try {
    const url = new URL(href, origin);
    if (url.origin !== origin || url.search || url.hash || url.username || url.password)
      return null;
    return url.pathname;
  } catch {
    return null;
  }
}

function canonicalPath(path: string): string {
  return path
    .split('/')
    .map((segment) => encodeURIComponent(decodePathSegment(segment)))
    .join('/');
}

function readWebDavResponses(xmlText: string): Element[] {
  let document: ReturnType<DOMParser['parseFromString']>;
  try {
    document = new DOMParser({
      onError: () => {
        throw new Error('Invalid WebDAV XML response.');
      },
    }).parseFromString(xmlText, 'application/xml');
  } catch {
    throw new BackupError('cloud-network', 'Failed to parse WebDAV directory response.');
  }

  const root = document.documentElement;
  if (!root || localNameOf(root) !== 'multistatus') {
    throw new BackupError('cloud-network', 'Unexpected WebDAV response root.');
  }

  return childElements(root, 'response');
}

function readStatus(element: Element): number {
  const status = firstChildElement(element, 'status')?.textContent?.trim() ?? '';
  return Number(/^HTTP\/\d+(?:\.\d+)?\s+(\d{3})(?:\s|$)/i.exec(status)?.[1]);
}

function readWebDavProperties(response: Element) {
  let resourceType: Element | null = null;
  let contentLength: string | null = null;
  let modifiedAt: string | null = null;
  let hasOkPropStat = false;
  const failedStatuses = new Set<number>();

  for (const propstat of childElements(response, 'propstat')) {
    const status = readStatus(propstat);
    if (!(status >= 200 && status < 300)) {
      failedStatuses.add(status);
      continue;
    }
    const prop = firstChildElement(propstat, 'prop');
    if (!prop) continue;
    hasOkPropStat = true;
    resourceType ??= firstChildElement(prop, 'resourcetype');
    contentLength ??= firstChildElement(prop, 'getcontentlength')?.textContent?.trim() ?? null;
    modifiedAt ??= normalizeModifiedAt(
      firstChildElement(prop, 'getlastmodified')?.textContent?.trim() ?? null,
    );
  }
  return {
    hasOkPropStat,
    resourceType,
    isCollection: resourceType !== null && firstChildElement(resourceType, 'collection') !== null,
    contentLength,
    modifiedAt,
    failedStatuses,
  };
}

function readWebDavResource(xml: string, origin: string, requestPath: string) {
  const expectedPath = canonicalPath(requestPath.replace(/\/$/, ''));
  const response = readWebDavResponses(xml).find((candidate) => {
    const path = responseHrefPath(candidate, origin);
    return path !== null && canonicalPath(path.replace(/\/$/, '')) === expectedPath;
  });
  if (!response) throw new BackupError('cloud-network', 'Missing WebDAV target response.');

  const status = readStatus(response);
  if (Number.isFinite(status) && (status < 200 || status >= 300)) {
    throw mapStatusToBackupError(status);
  }
  const properties = readWebDavProperties(response);
  if (properties.failedStatuses.has(401) || properties.failedStatuses.has(403)) {
    throw new BackupError('cloud-auth');
  }
  if (!properties.resourceType) {
    throw new BackupError(properties.failedStatuses.has(404) ? 'cloud-not-found' : 'cloud-network');
  }
  return properties;
}

export function parseWebDavPropfindXml(
  xmlText: string,
  origin: string,
  directoryRequestPath: string,
): CloudBackupEntry[] {
  const normalizedDir = canonicalPath(directoryRequestPath.replace(/\/$/, ''));
  const entriesByName = new Map<string, CloudBackupEntry>();

  for (const response of readWebDavResponses(xmlText)) {
    const hrefPath = responseHrefPath(response, origin);
    if (hrefPath === null) continue;
    const separator = hrefPath.lastIndexOf('/');
    if (canonicalPath(hrefPath.slice(0, separator)) !== normalizedDir) continue;
    const name = decodePathSegment(hrefPath.slice(separator + 1));
    if (!isMobileBackupArchiveName(name)) continue;

    const properties = readWebDavProperties(response);
    if (!properties.hasOkPropStat || properties.isCollection) continue;
    entriesByName.set(name, {
      name,
      size: normalizeSize(properties.contentLength),
      modifiedAt: properties.modifiedAt,
    });
  }

  return [...entriesByName.values()].sort((a, b) => {
    const aTime = a.modifiedAt ? Date.parse(a.modifiedAt) : -1;
    const bTime = b.modifiedAt ? Date.parse(b.modifiedAt) : -1;
    if (aTime !== bTime) return bTime - aTime;
    return b.name.localeCompare(a.name);
  });
}

export function createWebDavBackupTransport(config: WebDavBackupConfig): RemoteBackupTransport {
  const parsedUrl = new URL(config.url);
  const origin = parsedUrl.origin;
  const baseSegments = parsedUrl.pathname.split('/').filter(Boolean).map(decodePathSegment);
  const directorySegments = config.path.split('/').filter(Boolean);
  const baseRequestPath = encodePathSegments(baseSegments);
  const directoryRequestPath = encodePathSegments([...baseSegments, ...directorySegments]);
  const authHeaders = buildAuthHeaders(config.username, config.password);
  const client = createHttpClient({
    baseUrl: origin,
    serviceName: 'backup-webdav',
    timeoutMs: WEBDAV_REQUEST_TIMEOUT_MS,
  });

  const fileRequestPath = (filename: string): string => {
    if (!isMobileBackupArchiveName(filename)) {
      throw new BackupError('invalid', 'Invalid backup filename.');
    }
    return encodePathSegments([...baseSegments, ...directorySegments, filename]);
  };

  const propfind = async (
    path: string,
    depth: '0' | '1',
    operation: string,
    signal?: AbortSignal,
  ) => {
    try {
      const response = await client.request<string, string>({
        method: 'PROPFIND',
        path,
        headers: {
          ...authHeaders,
          Depth: depth,
          'Content-Type': 'application/xml; charset=utf-8',
        },
        body: depth === '0' ? PROPFIND_PROBE_BODY : PROPFIND_ALL_BODY,
        responseType: 'text',
        truncateResponse: true,
        maxResponseBytes: WEBDAV_MAX_PROPFIND_BYTES,
        credentials: 'omit',
        redirect: 'error',
        operation,
        signal,
      });
      if (response.status < 200 || response.status >= 300) {
        throw mapStatusToBackupError(response.status);
      }
      if (response.truncated === true) throw new BackupError('cloud-network');
      return response;
    } catch (error) {
      throw mapHttpErrorToBackupError(error);
    }
  };

  const probeCollection = async (
    path: string,
    operation: 'test_connection' | 'probe_dir',
    signal?: AbortSignal,
  ) => {
    const { data } = await propfind(path, '0', operation, signal);
    if (!readWebDavResource(data, origin, path).isCollection) {
      throw new BackupError('cloud-config', 'WebDAV directory is not a collection.');
    }
  };

  const ensureDirectory = async (signal?: AbortSignal): Promise<void> => {
    try {
      await probeCollection(directoryRequestPath, 'probe_dir', signal);
      return;
    } catch (error) {
      if (
        !(error instanceof BackupError) ||
        error.code !== 'cloud-not-found' ||
        !directorySegments.length
      ) {
        throw error;
      }
    }

    for (let index = 0; index < directorySegments.length; index += 1) {
      const currentPath = encodePathSegments([
        ...baseSegments,
        ...directorySegments.slice(0, index + 1),
      ]);
      try {
        await client.request<unknown>({
          method: 'MKCOL',
          path: currentPath,
          headers: authHeaders,
          credentials: 'omit',
          redirect: 'error',
          operation: 'create_dir',
          signal,
        });
      } catch (error) {
        if (!isHttpError(error) || error.status !== 405) throw mapHttpErrorToBackupError(error);
        await probeCollection(currentPath, 'probe_dir', signal);
      }
    }
  };

  const probeDownload = async (path: string, signal: AbortSignal): Promise<void> => {
    try {
      const response = await client.request<unknown>({
        method: 'HEAD',
        path,
        headers: authHeaders,
        credentials: 'omit',
        redirect: 'error',
        operation: 'probe_download',
        signal,
      });
      if (response.status >= 200 && response.status < 300) return;
      throw mapStatusToBackupError(response.status);
    } catch (error) {
      if (!isHttpError(error) || error.status !== 405) throw mapHttpErrorToBackupError(error);
    }
    const { data } = await propfind(path, '0', 'probe_download', signal);
    if (readWebDavResource(data, origin, path).isCollection) {
      throw new BackupError('cloud-not-found');
    }
  };

  return {
    async testConnection(signal?: AbortSignal): Promise<void> {
      await probeCollection(baseRequestPath, 'test_connection', signal);
    },

    async listBackups(signal?: AbortSignal): Promise<CloudBackupEntry[]> {
      try {
        const { data } = await propfind(directoryRequestPath, '1', 'list_backups', signal);
        return parseWebDavPropfindXml(data, origin, directoryRequestPath);
      } catch (error) {
        if (error instanceof BackupError && error.code === 'cloud-not-found') return [];
        throw error;
      }
    },

    async uploadBackup(
      filename: string,
      file: File,
      signal: AbortSignal,
      onProgress: (bytesSent: number, totalBytes: number) => void,
    ): Promise<void> {
      const targetPath = fileRequestPath(filename);
      await ensureDirectory(signal);
      try {
        const response = await propfind(targetPath, '0', 'probe_upload', signal);
        if (
          response.status === 207 &&
          readWebDavResource(response.data, origin, targetPath).isCollection
        ) {
          throw new BackupError('cloud-config', 'WebDAV backup path is a collection.');
        }
      } catch (error) {
        if (!(error instanceof BackupError) || error.code !== 'cloud-not-found') throw error;
      }
      await uploadBackupArchive({
        url: `${origin}${targetPath}`,
        file,
        headers: {
          ...authHeaders,
          'Content-Type': 'application/zip',
        },
        signal,
        onProgress,
      });
      try {
        const { data } = await propfind(targetPath, '0', 'verify_upload', signal);
        const { isCollection, contentLength } = readWebDavResource(data, origin, targetPath);
        if (
          isCollection ||
          (contentLength !== null && normalizeSize(contentLength) !== file.size)
        ) {
          throw new BackupError('cloud-network');
        }
      } catch (error) {
        if (error instanceof BackupError && error.code === 'cloud-not-found') {
          throw new BackupError('cloud-network');
        }
        throw error;
      }
    },

    async downloadBackup(
      filename: string,
      destination: File,
      signal: AbortSignal,
      onProgress: (receivedBytes: number, totalBytes: number) => void,
      maxBytes?: number,
    ): Promise<void> {
      const targetPath = fileRequestPath(filename);
      await probeDownload(targetPath, signal);
      await downloadBackupArchive({
        url: `${origin}${targetPath}`,
        destination,
        headers: authHeaders,
        maxBytes,
        signal,
        onProgress,
      });
    },

    async deleteBackup(filename: string, signal?: AbortSignal): Promise<void> {
      const targetPath = fileRequestPath(filename);
      try {
        await client.request<unknown>({
          method: 'DELETE',
          path: targetPath,
          headers: authHeaders,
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
