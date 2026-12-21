/**
 * `mini_app_pack`: validates and packs a multi-file Cherry Studio MiniApp into a standard
 * `.miniapp` ZIP artifact saved to the user's managed files so it can be previewed, installed,
 * and shared across Cherry Mobile and Cherry Studio Desktop.
 */

import { Directory, File, Paths } from 'expo-file-system';
import * as z from 'zod';

import { fileContent } from '@/backend/services/file/fileContent';
import { validateMiniAppFiles, writeMiniAppZipFile } from '@/backend/services/miniApp';
import type { FileEntry, FileEntryProvenance } from '@/shared/data/types/file';
import {
  isMiniAppError,
  MINI_APP_LIMITS,
  normalizePackagePath,
  resolveLocalizedText,
} from '@/shared/miniApp';
import { safeParseJson } from '@/shared/utils/safeParseJson';
import { sha256Hex } from '@/shared/utils/sha256';

import type { RuntimeJsonValue, RuntimeTool, RuntimeToolResult } from '../runtime';
import { toolValidationError, toRuntimeInputSchema } from './runtimeToolSchema';

export const MINI_APP_PACK_TOOL_NAME = 'mini_app_pack';
export const MINI_APP_MEDIA_TYPE = 'application/vnd.cherry-studio.miniapp+zip';

const MAX_PACK_FILES = 64;
const MAX_SINGLE_TEXT_FILE_BYTES = 1_048_576;

const fileEntrySchema = z.strictObject({
  path: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .describe(
      'Relative POSIX package path such as manifest.json, index.html, style.css, or app.js.',
    ),
  content: z.string().describe('UTF-8 file content.'),
});

export const miniAppPackInputSchema = z.strictObject({
  files: z
    .array(fileEntrySchema)
    .min(2)
    .max(MAX_PACK_FILES)
    .describe('Complete set of package files including manifest.json and the HTML entry file.'),
  filename: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Optional output archive filename ending in .miniapp.'),
});

export type MiniAppPackFilesPort = {
  createFileEntry(
    input: {
      folderId?: string | null;
      uri: string;
      mediaType: string;
      name: string;
      provenance: FileEntryProvenance;
      aiOperation?: 'generate' | 'edit';
    },
    signal?: AbortSignal,
  ): Promise<FileEntry>;
};

const utf8Encoder = new TextEncoder();

function invalid(code: string, message: string): RuntimeToolResult {
  return { value: { status: 'error', code, message }, artifacts: [] };
}

function buildOutputFilename(appId: string, version: string, requested?: string): string {
  if (requested) {
    const clean = requested.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^\.+/, '');
    if (clean) {
      return clean.toLowerCase().endsWith('.miniapp') ? clean : `${clean}.miniapp`;
    }
  }
  const slug = appId.split('.').slice(-1)[0] || 'miniapp';
  return `${slug}-${version}.miniapp`;
}

export function createMiniAppPackTool(
  filesPort: MiniAppPackFilesPort = fileContent,
  workspaceFolderId?: string | null,
): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: MINI_APP_PACK_TOOL_NAME },
    providerName: MINI_APP_PACK_TOOL_NAME,
    displayName: 'Pack MiniApp',
    description:
      'Validate and package a Cherry Studio MiniApp (manifest.json, index.html, and optional relative CSS/JS/SVG assets) into a standard installable .miniapp archive.',
    inputSchema: toRuntimeInputSchema(miniAppPackInputSchema),
    approval: 'auto',
    async execute({ input, signal }) {
      const parsed = miniAppPackInputSchema.safeParse(input);
      if (!parsed.success) {
        return invalid('invalid_tool_input', toolValidationError(parsed.error));
      }

      const fileMap = new Map<string, Uint8Array>();
      let totalBytes = 0;
      for (const item of parsed.data.files) {
        if (item.content.includes('\0')) {
          return invalid('invalid_file', `File "${item.path}" contains NUL characters.`);
        }
        const safePath = normalizePackagePath(item.path);
        if (!safePath) {
          return invalid('invalid_path', `Unsafe or reserved package path: ${item.path}`);
        }
        if (fileMap.has(safePath)) {
          return invalid('duplicate_path', `Duplicate package file path: ${safePath}`);
        }
        const bytes = utf8Encoder.encode(item.content);
        if (bytes.byteLength > MAX_SINGLE_TEXT_FILE_BYTES) {
          return invalid(
            'file_too_large',
            `File "${safePath}" exceeds the 1 MiB per-file authoring limit.`,
          );
        }
        totalBytes += bytes.byteLength;
        if (totalBytes > MINI_APP_LIMITS.maxExtractedBytes) {
          return invalid('package_too_large', 'Total MiniApp package size exceeds the limit.');
        }
        fileMap.set(safePath, bytes);
      }

      // If manifest.icon.path is declared without a matching sha256 yet, auto-fill the digest
      // from the bundled icon bytes so AI-authored packages always have valid checksums.
      const manifestRawBytes = fileMap.get('manifest.json');
      if (manifestRawBytes) {
        const parsedManifestJson = safeParseJson(new TextDecoder().decode(manifestRawBytes));
        if (
          parsedManifestJson.ok &&
          parsedManifestJson.value &&
          typeof parsedManifestJson.value === 'object' &&
          !Array.isArray(parsedManifestJson.value)
        ) {
          const obj = parsedManifestJson.value as Record<string, unknown>;
          if (obj.icon && typeof obj.icon === 'object' && !Array.isArray(obj.icon)) {
            const iconObj = obj.icon as Record<string, unknown>;
            const iconPath =
              typeof iconObj.path === 'string' ? normalizePackagePath(iconObj.path) : null;
            const iconBytes = iconPath ? fileMap.get(iconPath) : undefined;
            if (iconPath && iconBytes && (!iconObj.sha256 || typeof iconObj.sha256 !== 'string')) {
              const updatedManifest = {
                ...obj,
                icon: { path: iconPath, sha256: sha256Hex(iconBytes) },
              };
              fileMap.set(
                'manifest.json',
                utf8Encoder.encode(`${JSON.stringify(updatedManifest, null, 2)}\n`),
              );
            }
          }
        }
      }

      let validated;
      try {
        validated = validateMiniAppFiles(fileMap);
      } catch (error) {
        return invalid(
          isMiniAppError(error) ? error.code : 'invalid_manifest',
          error instanceof Error ? error.message : 'MiniApp package validation failed.',
        );
      }

      signal.throwIfAborted();
      const filename = buildOutputFilename(
        validated.manifest.id,
        validated.manifest.version,
        parsed.data.filename,
      );
      const tempDir = new Directory(Paths.cache, 'MiniAppPackTemp');
      if (!tempDir.exists) tempDir.create({ intermediates: true, idempotent: true });
      const tempFile = new File(
        tempDir,
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${filename}`,
      );

      try {
        await writeMiniAppZipFile(tempFile, validated.files, signal);
        signal.throwIfAborted();
        const entry = await filesPort.createFileEntry(
          {
            folderId: workspaceFolderId ?? null,
            uri: tempFile.uri,
            mediaType: MINI_APP_MEDIA_TYPE,
            name: filename,
            provenance: 'generated',
            aiOperation: 'generate',
          },
          signal,
        );

        const value: RuntimeJsonValue = {
          status: 'packed',
          fileEntryId: entry.id,
          filename: entry.filename,
          size: entry.size,
          fileCount: validated.files.size,
          manifest: {
            id: validated.manifest.id,
            name: resolveLocalizedText(validated.manifest.name, 'en'),
            description: resolveLocalizedText(validated.manifest.description, 'en'),
            version: validated.manifest.version,
            entry: validated.manifest.entry,
            permissions: [...validated.requiredPermissions],
            optionalPermissions: [...validated.optionalPermissions],
            network: [...validated.networkHosts],
          },
        };

        return {
          value,
          artifacts: [
            {
              ref: { kind: 'managed-file', fileEntryId: entry.id },
              mediaType: entry.mediaType,
              name: entry.filename,
              kind: 'created',
            },
          ],
        };
      } finally {
        try {
          if (tempFile.exists) tempFile.delete();
        } catch {
          // Best-effort cleanup of temp zip file.
        }
      }
    },
  };
}
