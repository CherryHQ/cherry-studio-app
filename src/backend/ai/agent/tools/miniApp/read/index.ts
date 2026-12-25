/**
 * `mini_app_read`: inspects installed Cherry Studio MiniApps so the Agent can iterate on
 * an existing MiniApp's files while preserving its user storage data.
 */

import * as z from 'zod';

import { getDefaultMiniAppStore, type MiniAppStore } from '@/backend/services/miniApps';
import { mediaTypeForMiniAppAsset, resolveLocalizedText } from '@/shared/miniApp';

import type { RuntimeJsonValue, RuntimeTool, RuntimeToolResult } from '../../../runtime';
import { toolValidationError, toRuntimeInputSchema } from '../../runtimeToolSchema';

export const MINI_APP_READ_TOOL_NAME = 'mini_app_read';

const MAX_TOTAL_TEXT_BYTES = 512 * 1024;
const MAX_SINGLE_FILE_BYTES = 256 * 1024;

const miniAppReadInputSchema = z.strictObject({
  appId: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Installed MiniApp reverse-DNS ID to inspect. Omit to list all installed MiniApps.'),
});

const TEXT_MEDIA_TYPES = new Set([
  'text/html',
  'text/css',
  'text/javascript',
  'application/javascript',
  'application/json',
  'image/svg+xml',
  'text/plain',
  'text/markdown',
]);

function isTextAsset(path: string): boolean {
  const mediaType = mediaTypeForMiniAppAsset(path);
  return TEXT_MEDIA_TYPES.has(mediaType) || mediaType.startsWith('text/');
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

export type MiniAppReadStorePort = Pick<
  MiniAppStore,
  'listRecords' | 'getRecord' | 'readAllPackageFiles' | 'storageKeys'
>;

export function createMiniAppReadTool(
  store: MiniAppReadStorePort = getDefaultMiniAppStore(),
): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: MINI_APP_READ_TOOL_NAME },
    providerName: MINI_APP_READ_TOOL_NAME,
    displayName: 'Read MiniApp',
    deferred: true,
    approval: 'auto',
    description:
      'List installed Cherry Studio MiniApps or read the source files and storage key names of a specific installed MiniApp so you can update it via mini_app_pack while keeping the same manifest.id.',
    inputSchema: toRuntimeInputSchema(miniAppReadInputSchema),
    async execute({ input }): Promise<RuntimeToolResult> {
      const parsed = miniAppReadInputSchema.safeParse(input ?? {});
      if (!parsed.success) {
        return {
          value: {
            status: 'error',
            code: 'invalid_input',
            message: toolValidationError(parsed.error),
          },
          artifacts: [],
        };
      }

      const { appId } = parsed.data;
      if (!appId) {
        const records = await store.listRecords();
        const apps = await Promise.all(
          records.map(async (record) => {
            const { keys } = await store.storageKeys(record.id).catch(() => ({ keys: [] }));
            return {
              id: record.id,
              name: resolveLocalizedText(record.manifest.name, 'en') || record.id,
              description: resolveLocalizedText(record.manifest.description, 'en'),
              version: record.manifest.version,
              pinned: record.pinned,
              storageKeys: keys,
            };
          }),
        );
        return { value: { apps } as RuntimeJsonValue, artifacts: [] };
      }

      const record = await store.getRecord(appId);
      if (!record) {
        return {
          value: {
            status: 'error',
            code: 'not_found',
            message: `MiniApp "${appId}" is not installed.`,
          },
          artifacts: [],
        };
      }

      const [packageFiles, storage] = await Promise.all([
        store.readAllPackageFiles(appId),
        store.storageKeys(appId).catch(() => ({ keys: [] })),
      ]);

      let totalBytes = 0;
      const files: RuntimeJsonValue[] = [];
      for (const [path, bytes] of [...packageFiles.entries()].sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        if (!isTextAsset(path)) {
          files.push({ path, binary: true, size: bytes.byteLength });
          continue;
        }
        if (
          bytes.byteLength > MAX_SINGLE_FILE_BYTES ||
          totalBytes + bytes.byteLength > MAX_TOTAL_TEXT_BYTES
        ) {
          files.push({ path, truncated: true, size: bytes.byteLength });
          continue;
        }
        totalBytes += bytes.byteLength;
        files.push({
          path,
          content: utf8Decoder.decode(bytes),
          size: bytes.byteLength,
        });
      }

      return {
        value: {
          id: record.id,
          manifest: record.manifest as unknown as RuntimeJsonValue,
          storageKeys: storage.keys,
          files,
        } as RuntimeJsonValue,
        artifacts: [],
      };
    },
  };
}
