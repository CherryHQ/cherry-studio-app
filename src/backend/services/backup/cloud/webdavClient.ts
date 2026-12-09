import { DOMParser, type Element } from '@xmldom/xmldom';
import { fromByteArray } from 'base64-js';
import type { File } from 'expo-file-system';

import { createHttpClient, isHttpError } from '@/backend/services/http';
import {
  BackupError,
  type CloudBackupEntry,
  type WebDavBackupConfig,
} from '@/shared/contracts/backup';

import { BACKUP_LIMITS } from '../backupFormat';
import { isMobileBackupArchiveName } from './cloudBackupStorage';
import {
  downloadBackupArchive,
  mapHttpErrorToBackupError,
  uploadBackupArchive,
} from './cloudBackupTransfer';
import type { RemoteBackupTransport } from './RemoteBackupTransport';

const WEBDAV_REQUEST_TIMEOUT_MS = 30_000;
const WEBDAV_MAX_PROPFIND_BYTES = 8 * 1024 * 1024;
const PROPFIND_ALL_BODY = `<?xml version="1.0" encoding="utf-8"?>
<propfind xmlns="DAV:">
  <prop>
    <displayname/>
    <resourcetype/>
    <getlastmodified/>
    <getcontentlength/>
  </prop>
</propfind>`;
const PROPFIND_PROBE_BODY = `<?xml version="1.0" encoding="utf-8"?>
<propfind xmlns="DAV:">
  <prop>
    <resourcetype/>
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

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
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

function extractHrefPath(rawHref: string): string {
  const trimmed = rawHref.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      return new URL(trimmed).pathname;
    } catch {
      return '';
    }
  }
  return trimmed;
}

export function parseWebDavPropfindXml(
  xmlText: string,
  directoryRequestPath: string,
): CloudBackupEntry[] {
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

  const normalizedDir = directoryRequestPath.replace(/\/+$/, '') || '/';
  const entriesByName = new Map<string, CloudBackupEntry>();

  for (const response of childElements(root, 'response')) {
    const hrefText = firstChildElement(response, 'href')?.textContent ?? '';
    const hrefPath = extractHrefPath(hrefText).replace(/\/+$/, '') || '/';
    if (hrefPath === normalizedDir) continue;

    let isCollection = false;
    let displayName: string | null = null;
    let size: number | null = null;
    let modifiedAt: string | null = null;
    let hasOkPropStat = false;

    for (const propstat of childElements(response, 'propstat')) {
      const statusText = firstChildElement(propstat, 'status')?.textContent?.trim() ?? '';
      if (statusText && !/\b2\d\d\b/.test(statusText)) continue;
      const prop = firstChildElement(propstat, 'prop');
      if (!prop) continue;
      hasOkPropStat = true;

      const resourceType = firstChildElement(prop, 'resourcetype');
      if (resourceType && firstChildElement(resourceType, 'collection')) {
        isCollection = true;
      }

      const nextDisplayName = firstChildElement(prop, 'displayname')?.textContent?.trim();
      if (nextDisplayName) displayName = nextDisplayName;

      const nextSize = normalizeSize(
        firstChildElement(prop, 'getcontentlength')?.textContent?.trim() ?? null,
      );
      if (nextSize !== null) size = nextSize;

      const nextModified = normalizeModifiedAt(
        firstChildElement(prop, 'getlastmodified')?.textContent?.trim() ?? null,
      );
      if (nextModified !== null) modifiedAt = nextModified;
    }

    if (!hasOkPropStat || isCollection) continue;

    const rawSegment = hrefPath.split('/').findLast(Boolean);
    const name = rawSegment ? decodeSegment(rawSegment) : (displayName ?? '');
    if (!isMobileBackupArchiveName(name)) continue;

    entriesByName.set(name, { name, size, modifiedAt });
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
  const baseSegments = parsedUrl.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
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

  const ensureDirectory = async (signal?: AbortSignal): Promise<void> => {
    if (directorySegments.length === 0) return;
    try {
      await client.request<string, string>({
        method: 'PROPFIND',
        path: directoryRequestPath,
        headers: {
          ...authHeaders,
          Depth: '0',
          'Content-Type': 'application/xml; charset=utf-8',
        },
        body: PROPFIND_PROBE_BODY,
        responseType: 'text',
        maxResponseBytes: WEBDAV_MAX_PROPFIND_BYTES,
        credentials: 'omit',
        operation: 'probe_dir',
        signal,
      });
      return;
    } catch (error) {
      if (!isHttpError(error) || error.status !== 404) {
        throw mapHttpErrorToBackupError(error);
      }
    }

    for (let index = 0; index < directorySegments.length; index += 1) {
      const currentPath = encodePathSegments([
        ...baseSegments,
        ...directorySegments.slice(0, index + 1),
      ]);
      try {
        await client.request<string>({
          method: 'MKCOL',
          path: currentPath,
          headers: authHeaders,
          responseType: 'text',
          credentials: 'omit',
          operation: 'create_dir',
          signal,
        });
      } catch (error) {
        if (isHttpError(error) && error.status === 405) {
          continue;
        }
        throw mapHttpErrorToBackupError(error);
      }
    }
  };

  return {
    async testConnection(signal?: AbortSignal): Promise<void> {
      try {
        await client.request<string, string>({
          method: 'PROPFIND',
          path: baseRequestPath,
          headers: {
            ...authHeaders,
            Depth: '0',
            'Content-Type': 'application/xml; charset=utf-8',
          },
          body: PROPFIND_PROBE_BODY,
          responseType: 'text',
          maxResponseBytes: WEBDAV_MAX_PROPFIND_BYTES,
          credentials: 'omit',
          operation: 'test_connection',
          signal,
        });
      } catch (error) {
        throw mapHttpErrorToBackupError(error);
      }
    },

    async listBackups(signal?: AbortSignal): Promise<CloudBackupEntry[]> {
      try {
        const response = await client.request<string, string>({
          method: 'PROPFIND',
          path: directoryRequestPath,
          headers: {
            ...authHeaders,
            Depth: '1',
            'Content-Type': 'application/xml; charset=utf-8',
          },
          body: PROPFIND_ALL_BODY,
          responseType: 'text',
          maxResponseBytes: WEBDAV_MAX_PROPFIND_BYTES,
          credentials: 'omit',
          operation: 'list_backups',
          signal,
        });
        return parseWebDavPropfindXml(response.data, directoryRequestPath);
      } catch (error) {
        if (isHttpError(error) && error.status === 404) {
          return [];
        }
        throw mapHttpErrorToBackupError(error);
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
    },

    async downloadBackup(
      filename: string,
      destination: File,
      signal: AbortSignal,
      onProgress: (receivedBytes: number, totalBytes: number) => void,
    ): Promise<void> {
      const targetPath = fileRequestPath(filename);
      await downloadBackupArchive({
        url: `${origin}${targetPath}`,
        destination,
        headers: authHeaders,
        maxBytes: BACKUP_LIMITS.archiveBytes,
        signal,
        onProgress,
      });
    },

    async deleteBackup(filename: string, signal?: AbortSignal): Promise<void> {
      const targetPath = fileRequestPath(filename);
      try {
        await client.request<string>({
          method: 'DELETE',
          path: targetPath,
          headers: authHeaders,
          responseType: 'text',
          credentials: 'omit',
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
