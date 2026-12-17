import { packAvatarMotion } from '@cherrystudio/avatar-motion/packer';
import {
  AVATAR_MOTION_EXTENSION,
  AVATAR_MOTION_MEDIA_TYPE,
  AvatarCellRoleSchema,
  AvatarFrameStyleSchema,
  AvatarMotionPresetSchema,
  DEFAULT_AVATAR_GRID_ORDER,
  type AvatarCellRole,
} from '@cherrystudio/avatar-motion/schema';
import * as z from 'zod';

import type { CreateInternalEntryInput } from '@/backend/services/file/fileStorage';
import type { ResolvedFile } from '@/shared/contracts';
import { AVATAR_PACK_TOOL_NAME } from '@/shared/data/types/builtInToolNames';
import {
  type FileEntry,
  type FileEntryId,
  FileEntryIdSchema,
  readableFilename,
  SafeNameSchema,
} from '@/shared/data/types/file';

import { createCallErrorToolResult, type RuntimeTool } from '../../runtime';
import { toRuntimeInputSchema } from '../runtimeToolSchema';
import type { WorkspaceFileAccess } from '../workspaceFileAccess';

export type AvatarPackToolDependencies = {
  files: {
    createInternalEntry(input: CreateInternalEntryInput): Promise<FileEntry>;
    discard(files: readonly FileEntry[]): Promise<void>;
    resolve(id: FileEntryId): Promise<ResolvedFile | null>;
  };
  pack?: typeof packAvatarMotion;
};

const gridOrderSchema = z
  .array(AvatarCellRoleSchema)
  .min(4)
  .max(4)
  .optional()
  .describe(
    'Order of the 4 cells (top-left, top-right, bottom-left, bottom-right) in a 2x2 state_sheet image. Defaults to ["idle", "happy_blink", "thinking", "active"].',
  );

const avatarPackSchema = z.strictObject({
  name: SafeNameSchema.describe('Short readable avatar name without extension, e.g. cyber-fox.'),
  mode: z
    .enum(['single', 'state_sheet'])
    .describe(
      'single packs one transparent base character for breathing/bounce motion; state_sheet slices and centroid-aligns a 2x2 transparent expression sheet.',
    ),
  base_image_id: FileEntryIdSchema.describe(
    'Managed image file_entry_id of the transparent base character image.',
  ),
  sheet_image_id: FileEntryIdSchema.optional().describe(
    'Required when mode is state_sheet: managed image file_entry_id of the 2x2 transparent expression grid.',
  ),
  grid_order: gridOrderSchema,
  motion_preset: AvatarMotionPresetSchema.optional().describe(
    'Motion intensity personality: calm, lively (default), or bouncy.',
  ),
  frame_style: AvatarFrameStyleSchema.optional().describe(
    'bare (default for transparent characters sitting cleanly on the header pill) or circle.',
  ),
});

export function createAvatarPackTool(
  dependencies: AvatarPackToolDependencies,
  access: Pick<WorkspaceFileAccess, 'resolveRead' | 'folderId'>,
  sourceModelId?: string,
): RuntimeTool {
  const pack = dependencies.pack ?? packAvatarMotion;

  return {
    ref: { source: 'builtin', capabilityId: AVATAR_PACK_TOOL_NAME },
    providerName: AVATAR_PACK_TOOL_NAME,
    displayName: 'Pack motion avatar',
    description:
      'Compile a transparent character image (mode: single) or a 2x2 transparent expression grid (mode: state_sheet) into a mobile-native animated `.cavatar` package using on-device Skia slicing, transparency verification, and centroid alignment. Returns a managed `.cavatar` artifact that displays as an interactive live preview and can be applied to an Agent with `agent_set_avatar`, plus a checkerboard QA preview PNG for `state_sheet` or warnings so you can inspect alignment with `read_file`.',
    inputSchema: toRuntimeInputSchema(avatarPackSchema),
    approval: 'auto',
    deferred: true,
    async execute({ input, signal }) {
      const parsed = avatarPackSchema.safeParse(input);
      if (!parsed.success) {
        return createCallErrorToolResult({
          code: 'avatar_pack_invalid_input',
          message: z.prettifyError(parsed.error),
          retryable: true,
          origin: 'tool',
        });
      }

      const data = parsed.data;
      if (data.mode === 'state_sheet' && !data.sheet_image_id) {
        return createCallErrorToolResult({
          code: 'avatar_pack_missing_sheet',
          message: 'sheet_image_id is required when mode is state_sheet.',
          retryable: true,
          origin: 'tool',
        });
      }

      signal.throwIfAborted();
      let baseFile: ResolvedFile | null;
      let sheetFile: ResolvedFile | null = null;
      try {
        const baseId = await access.resolveRead({ file_entry_id: data.base_image_id });
        baseFile = await dependencies.files.resolve(baseId);
        if (!baseFile || !baseFile.entry.mediaType.startsWith('image/')) {
          return createCallErrorToolResult({
            code: 'avatar_pack_invalid_base_image',
            message: 'base_image_id must reference an available image in this conversation.',
            retryable: false,
            origin: 'tool',
          });
        }
        if (data.mode === 'state_sheet' && data.sheet_image_id) {
          const sheetId = await access.resolveRead({ file_entry_id: data.sheet_image_id });
          sheetFile = await dependencies.files.resolve(sheetId);
          if (!sheetFile || !sheetFile.entry.mediaType.startsWith('image/')) {
            return createCallErrorToolResult({
              code: 'avatar_pack_invalid_sheet_image',
              message: 'sheet_image_id must reference an available image in this conversation.',
              retryable: false,
              origin: 'tool',
            });
          }
        }
      } catch (error) {
        if (signal.aborted) throw error;
        return createCallErrorToolResult({
          code: 'avatar_pack_reference_unavailable',
          message: 'Referenced image could not be accessed in this conversation.',
          retryable: false,
          origin: 'tool',
        });
      }

      signal.throwIfAborted();
      const created: FileEntry[] = [];
      try {
        const packed = await pack({
          mode: data.mode,
          baseImageUri: baseFile.uri,
          sheetImageUri: sheetFile?.uri,
          gridOrder:
            (data.grid_order as
              | readonly [AvatarCellRole, AvatarCellRole, AvatarCellRole, AvatarCellRole]
              | undefined) ?? DEFAULT_AVATAR_GRID_ORDER,
          motionPreset: data.motion_preset ?? 'lively',
          frameStyle: data.frame_style ?? 'bare',
          modelId: sourceModelId,
          includeQaPreview: data.mode === 'state_sheet',
          signal,
        });
        signal.throwIfAborted();

        const archiveName = readableFilename(data.name, {
          extension: AVATAR_MOTION_EXTENSION,
          fallback: 'avatar',
        });
        const archiveEntry = await dependencies.files.createInternalEntry({
          source: 'bytes',
          data: packed.archiveBytes,
          mediaType: AVATAR_MOTION_MEDIA_TYPE,
          name: archiveName,
          provenance: 'generated',
          aiOperation: 'generate',
          folderId: access.folderId,
        });
        created.push(archiveEntry);

        let qaEntry: FileEntry | undefined;
        if (
          packed.qaPreviewPngBytes &&
          (data.mode === 'state_sheet' || packed.warnings.length > 0)
        ) {
          const qaName = readableFilename(`${data.name}-qa`, {
            extension: 'png',
            fallback: 'avatar-qa',
          });
          qaEntry = await dependencies.files.createInternalEntry({
            source: 'bytes',
            data: packed.qaPreviewPngBytes,
            mediaType: 'image/png',
            name: qaName,
            provenance: 'generated',
            aiOperation: 'generate',
            folderId: access.folderId,
          });
          created.push(qaEntry);
        }

        const artifacts = created.map((entry) => ({
          ref: { kind: 'managed-file' as const, fileEntryId: entry.id },
          mediaType: entry.mediaType,
          name: entry.filename,
          kind: 'created' as const,
        }));

        return {
          value: {
            status: 'packed',
            avatarFileId: archiveEntry.id,
            avatarName: archiveEntry.filename,
            qaImageId: qaEntry?.id ?? null,
            kind: packed.manifest.kind,
            hasTransparency: packed.manifest.hasTransparency,
            effectiveFrameStyle: packed.manifest.frameStyle,
            motionPreset: packed.manifest.motionPreset,
            packageBytes: packed.archiveBytes.byteLength,
            warnings: packed.warnings,
          },
          artifacts,
        };
      } catch (error) {
        if (created.length > 0) {
          await dependencies.files.discard(created).catch(() => undefined);
        }
        if (signal.aborted) throw error;
        return createCallErrorToolResult({
          code: 'avatar_pack_failed',
          message:
            error instanceof Error ? error.message : 'Failed to compile the motion avatar package.',
          retryable: true,
          origin: 'tool',
        });
      }
    },
  };
}
