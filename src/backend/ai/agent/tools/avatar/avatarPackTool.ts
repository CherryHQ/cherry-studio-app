import {
  MAX_BACKDROP_TOLERANCE,
  MIN_BACKDROP_TOLERANCE,
  packAvatarMotion,
} from '@cherrystudio/avatar-motion/packer';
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
  grid_order: z
    .array(AvatarCellRoleSchema)
    .min(4)
    .max(4)
    .optional()
    .describe(
      'Order of the 4 cells (top-left, top-right, bottom-left, bottom-right) in a 2x2 state_sheet image. Defaults to ["idle", "happy_blink", "thinking", "active"].',
    ),
  motion_preset: AvatarMotionPresetSchema.optional().describe(
    'Motion intensity personality: calm, lively (default), or bouncy.',
  ),
  frame_style: AvatarFrameStyleSchema.optional().describe(
    'bare (default for transparent or cut-out characters sitting cleanly on the header pill) or circle.',
  ),
  background_removal: z
    .enum(['auto', 'solid_backdrop', 'none'])
    .optional()
    .describe(
      'auto (default) keeps native alpha or removes uniform solid backdrops on device; solid_backdrop forces flood-fill cutout; none skips cutout and uses circle fallback for opaque images.',
    ),
  backdrop_tolerance: z
    .number()
    .int()
    .min(MIN_BACKDROP_TOLERANCE)
    .max(MAX_BACKDROP_TOLERANCE)
    .optional()
    .describe(
      `RGB distance tolerance (${MIN_BACKDROP_TOLERANCE}-${MAX_BACKDROP_TOLERANCE}, default 38) for on-device solid-backdrop cutout. Retune and re-pack existing images instead of regenerating if edges show halo or clipping.`,
    ),
});

function toolError(code: string, message: string, retryable: boolean) {
  return createCallErrorToolResult({ code, message, retryable, origin: 'tool' });
}

export function createAvatarPackTool(
  dependencies: AvatarPackToolDependencies,
  access: Pick<WorkspaceFileAccess, 'resolveRead' | 'folderId'>,
  sourceModelId?: string,
): RuntimeTool {
  const pack = dependencies.pack ?? packAvatarMotion;

  async function resolveImageUri(fileEntryId: FileEntryId): Promise<string | null> {
    const resolvedId = await access.resolveRead({ file_entry_id: fileEntryId });
    const file = await dependencies.files.resolve(resolvedId);
    return file && file.entry.mediaType.startsWith('image/') ? file.uri : null;
  }

  function saveArtifact(
    baseName: string,
    extension: string,
    fallback: string,
    mediaType: string,
    data: Uint8Array,
  ): Promise<FileEntry> {
    return dependencies.files.createInternalEntry({
      source: 'bytes',
      data,
      mediaType,
      name: readableFilename(baseName, { extension, fallback }),
      provenance: 'generated',
      aiOperation: 'generate',
      folderId: access.folderId,
    });
  }

  return {
    ref: { source: 'builtin', capabilityId: AVATAR_PACK_TOOL_NAME },
    providerName: AVATAR_PACK_TOOL_NAME,
    displayName: 'Pack motion avatar',
    description:
      'Compile a transparent or clean solid-backdrop character image (mode: single) or a 2x2 expression grid (mode: state_sheet) into a mobile-native animated `.cavatar` package using on-device Skia backdrop cutout, slicing, transparency verification, and centroid alignment. Works with any drawing model. Returns a managed `.cavatar` artifact that displays as an interactive live preview and can be applied to an Agent with `agent_set_avatar`, plus `cutoutMethod` and a checkerboard QA preview PNG for `state_sheet` or warnings so you can inspect alignment with `read_file` or retune `backdrop_tolerance` without regenerating.',
    inputSchema: toRuntimeInputSchema(avatarPackSchema),
    approval: 'auto',
    deferred: true,
    async execute({ input, signal }) {
      const parsed = avatarPackSchema.safeParse(input);
      if (!parsed.success) {
        return toolError('avatar_pack_invalid_input', z.prettifyError(parsed.error), true);
      }

      const data = parsed.data;
      if (data.mode === 'state_sheet' && !data.sheet_image_id) {
        return toolError(
          'avatar_pack_missing_sheet',
          'sheet_image_id is required when mode is state_sheet.',
          true,
        );
      }

      signal.throwIfAborted();
      let baseImageUri: string | null;
      let sheetImageUri: string | null = null;
      try {
        baseImageUri = await resolveImageUri(data.base_image_id);
        if (!baseImageUri) {
          return toolError(
            'avatar_pack_invalid_base_image',
            'base_image_id must reference an available image in this conversation.',
            false,
          );
        }
        if (data.mode === 'state_sheet' && data.sheet_image_id) {
          sheetImageUri = await resolveImageUri(data.sheet_image_id);
          if (!sheetImageUri) {
            return toolError(
              'avatar_pack_invalid_sheet_image',
              'sheet_image_id must reference an available image in this conversation.',
              false,
            );
          }
        }
      } catch (error) {
        if (signal.aborted) throw error;
        return toolError(
          'avatar_pack_reference_unavailable',
          'Referenced image could not be accessed in this conversation.',
          false,
        );
      }

      signal.throwIfAborted();
      const created: FileEntry[] = [];
      try {
        const packed = await pack({
          mode: data.mode,
          baseImageUri,
          sheetImageUri: sheetImageUri ?? undefined,
          gridOrder:
            (data.grid_order as
              | readonly [AvatarCellRole, AvatarCellRole, AvatarCellRole, AvatarCellRole]
              | undefined) ?? DEFAULT_AVATAR_GRID_ORDER,
          motionPreset: data.motion_preset ?? 'lively',
          frameStyle: data.frame_style ?? 'bare',
          backgroundRemoval: data.background_removal,
          backdropTolerance: data.backdrop_tolerance,
          modelId: sourceModelId,
          signal,
        });
        signal.throwIfAborted();

        const archiveEntry = await saveArtifact(
          data.name,
          AVATAR_MOTION_EXTENSION,
          'avatar',
          AVATAR_MOTION_MEDIA_TYPE,
          packed.archiveBytes,
        );
        created.push(archiveEntry);

        let qaEntry: FileEntry | undefined;
        if (packed.qaPreviewPngBytes) {
          qaEntry = await saveArtifact(
            `${data.name}-qa`,
            'png',
            'avatar-qa',
            'image/png',
            packed.qaPreviewPngBytes,
          );
          created.push(qaEntry);
        }

        return {
          value: {
            status: 'packed',
            avatarFileId: archiveEntry.id,
            avatarName: archiveEntry.filename,
            qaImageId: qaEntry?.id ?? null,
            kind: packed.manifest.kind,
            cutoutMethod: packed.cutoutMethod,
            hasTransparency: packed.manifest.hasTransparency,
            effectiveFrameStyle: packed.manifest.frameStyle,
            motionPreset: packed.manifest.motionPreset,
            packageBytes: packed.archiveBytes.byteLength,
            warnings: packed.warnings,
          },
          artifacts: created.map((entry) => ({
            ref: { kind: 'managed-file' as const, fileEntryId: entry.id },
            mediaType: entry.mediaType,
            name: entry.filename,
            kind: 'created' as const,
          })),
        };
      } catch (error) {
        if (created.length > 0) {
          await dependencies.files.discard(created).catch(() => undefined);
        }
        if (signal.aborted) throw error;
        return toolError(
          'avatar_pack_failed',
          error instanceof Error ? error.message : 'Failed to compile the motion avatar package.',
          true,
        );
      }
    },
  };
}
