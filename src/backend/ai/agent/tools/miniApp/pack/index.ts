/**
 * `mini_app_pack`: validates and packs a multi-file Cherry Studio MiniApp into a standard
 * `.miniapp` ZIP artifact saved to the user's managed files so it can be previewed, installed,
 * and shared across Cherry Mobile and Cherry Studio Desktop.
 */

import { Directory, File, Paths } from 'expo-file-system';
import * as z from 'zod';

import { fileLibraryService } from '@/backend/data/services/fileLibrary';
import { CACHE_STORAGE_RESOURCES } from '@/backend/data/storage/manifest';
import { fileContent } from '@/backend/services/file';
import {
  getDefaultMiniAppStore,
  inspectMiniAppFileUri,
  rasterizeMiniAppSvgIconToPng,
  validateMiniAppFiles,
  writeMiniAppZipFile,
  type MiniAppStore,
} from '@/backend/services/miniApps';
import {
  type FileEntry,
  type FileEntryId,
  FileEntryIdSchema,
  type FileEntryProvenance,
} from '@/shared/data/types/file';
import {
  isMiniAppError,
  MINI_APP_LIMITS,
  normalizeLocalizedManifestField,
  normalizePackagePath,
} from '@/shared/miniApp';
import { safeParseJson } from '@/shared/utils/safeParseJson';
import { sha256Hex } from '@/shared/utils/sha256';

import type { ManagedFileResolver } from '../../../resources/managedFileResolver';
import type { RuntimeJsonValue, RuntimeTool, RuntimeToolResult } from '../../../runtime';
import { toolValidationError, toRuntimeInputSchema } from '../../runtimeToolSchema';
import type { WorkspaceFileAccess } from '../../workspaceFileAccess';

export const MINI_APP_PACK_TOOL_NAME = 'mini_app_pack';
export const MINI_APP_MEDIA_TYPE = 'application/vnd.cherry-studio.miniapp+zip';

const MAX_PACK_FILES = 64;
const MAX_SINGLE_TEXT_FILE_BYTES = 1_048_576;

const fileEntrySchema = z
  .strictObject({
    path: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .describe(
        'Relative POSIX package path such as manifest.json, index.html, style.css, app.js, or a static icon.svg (xmlns="http://www.w3.org/2000/svg", viewBox="0 0 64 64").',
      ),
    content: z
      .string()
      .optional()
      .describe('Inline UTF-8 file content. Provide either content or file_entry_id, not both.'),
    file_entry_id: z
      .uuid()
      .optional()
      .describe(
        'Managed fileEntryId from write_file or this conversation/workspace. Preferred for large multi-file apps so you do not re-emit large code inline.',
      ),
  })
  .refine(
    (item) => (item.content !== undefined) !== (item.file_entry_id !== undefined),
    'Provide exactly one of content or file_entry_id for each package file.',
  );

export const miniAppPackInputSchema = z
  .strictObject({
    base_app_id: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe(
        'Optional installed MiniApp ID to update incrementally. Existing package files are preserved unless replaced in files or removed via remove_paths.',
      ),
    remove_paths: z
      .array(z.string().trim().min(1).max(256))
      .max(MAX_PACK_FILES)
      .optional()
      .describe('Relative POSIX paths to delete from base_app_id before overlaying files.'),
    files: z
      .array(fileEntrySchema)
      .min(1)
      .max(MAX_PACK_FILES)
      .describe('Package files to write or overlay (manifest.json + entry HTML when creating).'),
    filename: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe('Optional output archive filename ending in .miniapp.'),
  })
  .refine(
    (data) => Boolean(data.base_app_id) || data.files.length >= 2,
    'Provide at least 2 files (manifest.json and entry HTML) when not specifying base_app_id.',
  );

export type MiniAppPackFilesPort = {
  createFileEntry(
    input: {
      folderId?: string | null;
      baseFileEntryId?: FileEntryId;
      uri: string;
      mediaType: string;
      name: string;
      provenance: FileEntryProvenance;
      aiOperation?: 'generate' | 'edit';
    },
    signal?: AbortSignal,
  ): Promise<FileEntry>;
  findActiveByName?: (
    folderId: string | null,
    name: string,
  ) => Promise<{ currentEntryId: FileEntryId; mediaType: string } | null>;
  getFolderIdForEntry?: (id: FileEntryId) => Promise<string | null | undefined>;
  getUri?: (id: FileEntryId) => Promise<string | null | undefined>;
};

export type MiniAppPackStorePort = Pick<MiniAppStore, 'getRecord'> &
  Partial<Pick<MiniAppStore, 'readAllPackageFiles'>>;

export type MiniAppPackSourceFilesPort = {
  access: Pick<WorkspaceFileAccess, 'resolveRead'>;
  resolver: Pick<ManagedFileResolver, 'resolveAvailable' | 'readAsBytes'>;
};

const defaultFilesPort: MiniAppPackFilesPort = {
  createFileEntry: (input, signal) => fileContent.createFileEntry(input, signal),
  findActiveByName: (folderId, name) => fileLibraryService.findActiveFileByName(folderId, name),
  getFolderIdForEntry: async (id) => (await fileLibraryService.fileForEntry(id))?.folderId,
  getUri: (id) => fileContent.getUri(id),
};

const utf8Encoder = new TextEncoder();

function invalid(code: string, message: string): RuntimeToolResult {
  return { value: { status: 'error', code, message }, artifacts: [] };
}

function buildOutputFilename(appId: string, requested?: string): string {
  if (requested) {
    const clean = requested.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^\.+/, '');
    if (clean) {
      return clean.toLowerCase().endsWith('.miniapp') ? clean : `${clean}.miniapp`;
    }
  }
  const slug = appId.split('.').slice(-1)[0] || 'miniapp';
  return `${slug}.miniapp`;
}

function buildQualifiedFilename(appId: string): string {
  const safe = appId.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^\.+/, '') || 'miniapp';
  return safe.toLowerCase().endsWith('.miniapp') ? safe : `${safe}.miniapp`;
}

export function createMiniAppPackTool(
  filesPort: MiniAppPackFilesPort = defaultFilesPort,
  workspaceFolderId?: string | null,
  miniAppStore: MiniAppPackStorePort | undefined = getDefaultMiniAppStore(),
  sourceFiles?: MiniAppPackSourceFilesPort,
): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: MINI_APP_PACK_TOOL_NAME },
    providerName: MINI_APP_PACK_TOOL_NAME,
    displayName: 'Pack MiniApp',
    deferred: true,
    description:
      'Validate and package a Cherry Studio MiniApp (manifest.json with localized { zh, en } text, index.html, static full-bleed icon.svg with xmlns="http://www.w3.org/2000/svg" and viewBox="0 0 64 64", and optional relative CSS/JS assets) into a standard installable .miniapp archive. Automatically rasterizes icon.svg into a cross-platform icon.png when Skia is active and overwrites the previous archive for the same app so only the latest version is kept.',
    inputSchema: toRuntimeInputSchema(miniAppPackInputSchema),
    approval: 'auto',
    async execute({ input, signal }) {
      const parsed = miniAppPackInputSchema.safeParse(input);
      if (!parsed.success) {
        return invalid('invalid_tool_input', toolValidationError(parsed.error));
      }

      const fileMap = new Map<string, Uint8Array>();
      let totalBytes = 0;

      if (parsed.data.base_app_id) {
        if (!miniAppStore?.readAllPackageFiles) {
          return invalid(
            'unavailable',
            'Incremental packaging is unavailable without an installed MiniApp store.',
          );
        }
        const existingFiles = await miniAppStore
          .readAllPackageFiles(parsed.data.base_app_id)
          .catch((error: unknown) => {
            if (isMiniAppError(error) && error.code === 'Unavailable') return null;
            throw error;
          });
        if (!existingFiles?.size) {
          return invalid(
            'not_found',
            `Base MiniApp "${parsed.data.base_app_id}" is not installed or has no package files.`,
          );
        }
        for (const [existingPath, existingBytes] of existingFiles) {
          const safeExisting = normalizePackagePath(existingPath);
          if (!safeExisting) continue;
          fileMap.set(safeExisting, existingBytes);
        }
        for (const removePath of parsed.data.remove_paths ?? []) {
          const safeRemove = normalizePackagePath(removePath);
          if (safeRemove) fileMap.delete(safeRemove);
        }
        for (const existingBytes of fileMap.values()) {
          totalBytes += existingBytes.byteLength;
        }
      }

      const overlaidPaths = new Set<string>();
      for (const item of parsed.data.files) {
        const safePath = normalizePackagePath(item.path);
        if (!safePath) {
          return invalid('invalid_path', `Unsafe or reserved package path: ${item.path}`);
        }
        if (overlaidPaths.has(safePath)) {
          return invalid('duplicate_path', `Duplicate package file path: ${safePath}`);
        }
        overlaidPaths.add(safePath);

        let bytes: Uint8Array;
        if (item.file_entry_id !== undefined) {
          if (!sourceFiles) {
            return invalid(
              'unavailable',
              'Managed file references are unavailable in this runtime.',
            );
          }
          let resolvedId: FileEntryId;
          try {
            resolvedId = await sourceFiles.access.resolveRead({
              file_entry_id: item.file_entry_id,
            });
          } catch (error) {
            return invalid(
              'unauthorized_file',
              error instanceof Error ? error.message : 'File is not accessible in this turn.',
            );
          }
          signal.throwIfAborted();
          const fact = (await sourceFiles.resolver.resolveAvailable([resolvedId])).get(resolvedId);
          if (!fact) {
            return invalid(
              'file_not_found',
              `Referenced file "${item.path}" (${item.file_entry_id}) is unavailable.`,
            );
          }
          const loaded = await sourceFiles.resolver.readAsBytes(fact, signal);
          if (!loaded) {
            return invalid(
              'file_unavailable',
              `Could not read bytes for "${item.path}" (${item.file_entry_id}).`,
            );
          }
          if (loaded.byteLength > MINI_APP_LIMITS.maxIconBytes) {
            return invalid(
              'file_too_large',
              `File "${safePath}" exceeds the 5 MiB per-file limit.`,
            );
          }
          bytes = loaded;
        } else {
          const content = item.content ?? '';
          if (content.includes('\0')) {
            return invalid('invalid_file', `File "${item.path}" contains NUL characters.`);
          }
          bytes = utf8Encoder.encode(content);
          if (bytes.byteLength > MAX_SINGLE_TEXT_FILE_BYTES) {
            return invalid(
              'file_too_large',
              `File "${safePath}" exceeds the 1 MiB per-file authoring limit.`,
            );
          }
        }
        const previousBytes = fileMap.get(safePath);
        totalBytes = totalBytes - (previousBytes?.byteLength ?? 0) + bytes.byteLength;
        if (totalBytes > MINI_APP_LIMITS.maxExtractedBytes) {
          return invalid('package_too_large', 'Total MiniApp package size exceeds the limit.');
        }
        fileMap.set(safePath, bytes);
      }

      // Normalize localized fields for Desktop/Mobile compatibility, auto-rasterize static
      // icon.svg into a universal 128x128 icon.png when Skia is active (keeping icon.svg in
      // the archive for future edits), and refresh icon SHA-256 digests so hashes never go stale.
      const manifestRawBytes = fileMap.get('manifest.json');
      if (manifestRawBytes) {
        const parsedManifestJson = safeParseJson(new TextDecoder().decode(manifestRawBytes));
        if (
          parsedManifestJson.ok &&
          parsedManifestJson.value &&
          typeof parsedManifestJson.value === 'object' &&
          !Array.isArray(parsedManifestJson.value)
        ) {
          const obj = { ...(parsedManifestJson.value as Record<string, unknown>) };
          try {
            if (obj.name !== undefined) {
              obj.name = normalizeLocalizedManifestField(
                obj.name,
                'name',
                MINI_APP_LIMITS.maxNameLength,
                true,
              );
            }
            if (obj.description !== undefined) {
              obj.description = normalizeLocalizedManifestField(
                obj.description,
                'description',
                MINI_APP_LIMITS.maxDescriptionLength,
                true,
              );
            }
            if (obj.releaseNotes !== undefined) {
              const normalizedNotes = normalizeLocalizedManifestField(
                obj.releaseNotes,
                'releaseNotes',
                MINI_APP_LIMITS.maxReleaseNotesLength,
                false,
              );
              if (normalizedNotes === undefined) delete obj.releaseNotes;
              else obj.releaseNotes = normalizedNotes;
            }
          } catch (error) {
            return invalid(
              isMiniAppError(error) ? error.code : 'invalid_manifest',
              error instanceof Error ? error.message : 'MiniApp manifest localization is invalid.',
            );
          }

          const rawIcon =
            obj.icon && typeof obj.icon === 'object' && !Array.isArray(obj.icon)
              ? (obj.icon as Record<string, unknown>)
              : null;
          const declaredIconPath =
            rawIcon && typeof rawIcon.path === 'string' ? normalizePackagePath(rawIcon.path) : null;

          const updatedSvgOverlay = overlaidPaths.has('icon.svg') && !overlaidPaths.has('icon.png');
          const svgCandidatePath =
            updatedSvgOverlay &&
            (obj.icon === undefined ||
              declaredIconPath === 'icon.svg' ||
              (Boolean(parsed.data.base_app_id) && declaredIconPath === 'icon.png'))
              ? 'icon.svg'
              : declaredIconPath?.toLowerCase().endsWith('.svg') && !overlaidPaths.has('icon.png')
                ? declaredIconPath
                : obj.icon === undefined && fileMap.has('icon.svg')
                  ? 'icon.svg'
                  : null;

          if (svgCandidatePath) {
            const svgBytes = fileMap.get(svgCandidatePath);
            if (svgBytes) {
              const rasterizedPng = rasterizeMiniAppSvgIconToPng(svgBytes);
              if (rasterizedPng) {
                fileMap.set('icon.png', rasterizedPng);
                obj.icon = { path: 'icon.png', sha256: sha256Hex(rasterizedPng) };
              } else {
                obj.icon = { path: svgCandidatePath, sha256: sha256Hex(svgBytes) };
              }
            }
          } else if (declaredIconPath) {
            const iconBytes = fileMap.get(declaredIconPath);
            if (iconBytes) {
              obj.icon = { path: declaredIconPath, sha256: sha256Hex(iconBytes) };
            }
          }

          fileMap.set('manifest.json', utf8Encoder.encode(`${JSON.stringify(obj, null, 2)}\n`));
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
      const targetFolderId = workspaceFolderId ?? null;
      let filename = buildOutputFilename(validated.manifest.id, parsed.data.filename);

      let previousInstalledEntryId: FileEntryId | null = null;
      if (miniAppStore) {
        try {
          const installed = await miniAppStore.getRecord(validated.manifest.id);
          if (installed?.source.kind === 'agent' && installed.source.fileEntryId) {
            const parsedEntryId = FileEntryIdSchema.safeParse(installed.source.fileEntryId);
            if (parsedEntryId.success) {
              previousInstalledEntryId = parsedEntryId.data;
            }
          }
        } catch {
          // Best-effort lookup; packing still proceeds if store metadata is unavailable.
        }
      }

      const matchesAppId = async (entryId: FileEntryId): Promise<boolean> => {
        if (!filesPort.getUri) return true;
        try {
          const uri = await filesPort.getUri(entryId);
          if (!uri) return false;
          const inspected = await inspectMiniAppFileUri(uri, signal);
          return inspected.manifest.id === validated.manifest.id;
        } catch {
          return false;
        }
      };

      let baseFileEntryId: FileEntryId | undefined;
      if (previousInstalledEntryId) {
        try {
          const previousFolderId = await filesPort.getFolderIdForEntry?.(previousInstalledEntryId);
          if (previousFolderId === targetFolderId) {
            baseFileEntryId = previousInstalledEntryId;
          }
        } catch {
          // Ignore stale installed entry references.
        }
      }

      if (!baseFileEntryId) {
        const foundByName = await filesPort.findActiveByName?.(targetFolderId, filename);
        const existingByName = foundByName?.mediaType === MINI_APP_MEDIA_TYPE ? foundByName : null;
        if (existingByName) {
          if (await matchesAppId(existingByName.currentEntryId)) {
            baseFileEntryId = existingByName.currentEntryId;
          } else {
            filename = buildQualifiedFilename(validated.manifest.id);
            const qualifiedFound = await filesPort.findActiveByName?.(targetFolderId, filename);
            const qualifiedExisting =
              qualifiedFound?.mediaType === MINI_APP_MEDIA_TYPE ? qualifiedFound : null;
            if (qualifiedExisting && (await matchesAppId(qualifiedExisting.currentEntryId))) {
              baseFileEntryId = qualifiedExisting.currentEntryId;
            }
          }
        }
      }

      const tempDir = new Directory(Paths.cache, CACHE_STORAGE_RESOURCES.miniAppPackTemp.name);
      if (!tempDir.exists) tempDir.create({ intermediates: true, idempotent: true });
      const tempFile = new File(
        tempDir,
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${filename}`,
      );

      try {
        await writeMiniAppZipFile(tempFile, validated.files, signal);
        signal.throwIfAborted();
        const entry = await filesPort.createFileEntry(
          baseFileEntryId
            ? {
                folderId: targetFolderId,
                baseFileEntryId,
                uri: tempFile.uri,
                mediaType: MINI_APP_MEDIA_TYPE,
                name: filename,
                provenance: 'generated',
                aiOperation: 'edit',
              }
            : {
                folderId: targetFolderId,
                uri: tempFile.uri,
                mediaType: MINI_APP_MEDIA_TYPE,
                name: filename,
                provenance: 'generated',
                aiOperation: previousInstalledEntryId ? 'edit' : 'generate',
              },
          signal,
        );

        const replaced = Boolean(baseFileEntryId);

        const value: RuntimeJsonValue = {
          status: 'packed',
          replaced,
          fileEntryId: entry.id,
          filename: entry.filename,
          size: entry.size,
          fileCount: validated.files.size,
          iconDataUrl: validated.iconDataUrl,
          manifest: {
            id: validated.manifest.id,
            name: validated.manifest.name as RuntimeJsonValue,
            description: validated.manifest.description as RuntimeJsonValue,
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
              kind: replaced ? 'derived' : 'created',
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
