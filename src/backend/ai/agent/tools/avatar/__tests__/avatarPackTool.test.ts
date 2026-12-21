import { AVATAR_MOTION_MEDIA_TYPE } from '@cherrystudio/avatar-motion/schema';

import type { FileEntry, FileEntryId } from '@/shared/data/types/file';

import { createAvatarPackTool } from '../avatarPackTool';

const BASE_ID = '11111111-1111-4111-8111-111111111111' as FileEntryId;
const SHEET_ID = '22222222-2222-4222-8222-222222222222' as FileEntryId;
const OUT_ID = '33333333-3333-4333-8333-333333333333' as FileEntryId;
const QA_ID = '44444444-4444-4444-8444-444444444444' as FileEntryId;

function makeFileEntry(id: FileEntryId, filename: string, mediaType: string): FileEntry {
  return {
    id,
    filename,
    mediaType,
    size: 1024,
    provenance: 'generated',
    createdAt: 1,
    updatedAt: 1,
  } as FileEntry;
}

describe('createAvatarPackTool', () => {
  it('packs a 2x2 state_sheet into managed .cavatar and QA PNG artifacts', async () => {
    const createInternalEntry = jest
      .fn()
      .mockResolvedValueOnce(makeFileEntry(OUT_ID, 'cyber-fox.cavatar', AVATAR_MOTION_MEDIA_TYPE))
      .mockResolvedValueOnce(makeFileEntry(QA_ID, 'cyber-fox-qa.png', 'image/png'));
    const pack = jest.fn(async () => ({
      archiveBytes: new Uint8Array([80, 75, 3, 4]),
      qaPreviewPngBytes: new Uint8Array([137, 80, 78, 71]),
      cutoutMethod: 'native_alpha' as const,
      warnings: [],
      manifest: {
        version: 1 as const,
        kind: 'state-sheet' as const,
        frameStyle: 'bare' as const,
        motionPreset: 'lively' as const,
        hasTransparency: true,
        atlasSize: { width: 512, height: 512 },
        posterFile: 'poster.webp' as const,
        atlasFile: 'atlas.webp' as const,
        frames: [
          { role: 'idle' as const, src: { x: 0, y: 0, w: 256, h: 256 }, anchor: { x: 0, y: 0 } },
        ],
        provenance: { createdAt: '2026-12-17T10:00:00.000Z' },
      },
    }));

    const tool = createAvatarPackTool(
      {
        files: {
          createInternalEntry,
          discard: jest.fn(async () => undefined),
          resolve: jest.fn(async (id) => ({
            entry: makeFileEntry(id, `${id}.png`, 'image/png'),
            uri: `file:///files/${id}.png`,
          })),
        },
        pack,
      },
      {
        folderId: null,
        resolveRead: jest.fn(async ({ file_entry_id }) => file_entry_id as FileEntryId),
      },
      'google::gemini-nano-banana-3',
    );

    const result = await tool.execute({
      turnId: 'turn-1',
      toolCallId: 'call-1',
      input: {
        name: 'cyber-fox',
        mode: 'state_sheet',
        base_image_id: BASE_ID,
        sheet_image_id: SHEET_ID,
      },
      signal: new AbortController().signal,
    });

    expect(pack).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'state_sheet',
        baseImageUri: `file:///files/${BASE_ID}.png`,
        sheetImageUri: `file:///files/${SHEET_ID}.png`,
      }),
    );
    expect(result.value).toMatchObject({
      status: 'packed',
      avatarFileId: OUT_ID,
      qaImageId: QA_ID,
      cutoutMethod: 'native_alpha',
      hasTransparency: true,
      effectiveFrameStyle: 'bare',
    });
    expect(result.artifacts).toHaveLength(2);
    expect(result.artifacts[0]).toMatchObject({
      mediaType: AVATAR_MOTION_MEDIA_TYPE,
      ref: { kind: 'managed-file', fileEntryId: OUT_ID },
    });
  });

  it('rejects state_sheet requests missing sheet_image_id', async () => {
    const tool = createAvatarPackTool(
      {
        files: {
          createInternalEntry: jest.fn(),
          discard: jest.fn(),
          resolve: jest.fn(),
        },
        pack: jest.fn(),
      },
      {
        folderId: null,
        resolveRead: jest.fn(),
      },
    );

    const result = await tool.execute({
      turnId: 'turn-2',
      toolCallId: 'call-2',
      input: {
        name: 'fox',
        mode: 'state_sheet',
        base_image_id: BASE_ID,
      },
      signal: new AbortController().signal,
    });

    expect(result.failure?.error.code).toBe('avatar_pack_missing_sheet');
  });

  it('forwards backdrop removal options and returns cutoutMethod for solid-backdrop single packs', async () => {
    const createInternalEntry = jest
      .fn()
      .mockResolvedValueOnce(makeFileEntry(OUT_ID, 'plush-cat.cavatar', AVATAR_MOTION_MEDIA_TYPE));
    const pack = jest.fn(async () => ({
      archiveBytes: new Uint8Array([80, 75, 3, 4]),
      cutoutMethod: 'skia_backdrop' as const,
      warnings: [],
      manifest: {
        version: 1 as const,
        kind: 'single' as const,
        frameStyle: 'bare' as const,
        motionPreset: 'bouncy' as const,
        hasTransparency: true,
        atlasSize: { width: 512, height: 512 },
        posterFile: 'poster.webp' as const,
        atlasFile: 'atlas.webp' as const,
        frames: [
          { role: 'idle' as const, src: { x: 0, y: 0, w: 512, h: 512 }, anchor: { x: 0, y: 0 } },
        ],
        provenance: { createdAt: '2026-12-21T10:00:00.000Z' },
      },
    }));

    const tool = createAvatarPackTool(
      {
        files: {
          createInternalEntry,
          discard: jest.fn(async () => undefined),
          resolve: jest.fn(async (id) => ({
            entry: makeFileEntry(id, `${id}.png`, 'image/png'),
            uri: `file:///files/${id}.png`,
          })),
        },
        pack,
      },
      {
        folderId: null,
        resolveRead: jest.fn(async ({ file_entry_id }) => file_entry_id as FileEntryId),
      },
      'openai::opaque-model',
    );

    const result = await tool.execute({
      turnId: 'turn-3',
      toolCallId: 'call-3',
      input: {
        name: 'plush-cat',
        mode: 'single',
        base_image_id: BASE_ID,
        background_removal: 'solid_backdrop',
        backdrop_tolerance: 52,
        motion_preset: 'bouncy',
      },
      signal: new AbortController().signal,
    });

    expect(pack).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'single',
        baseImageUri: `file:///files/${BASE_ID}.png`,
        backgroundRemoval: 'solid_backdrop',
        backdropTolerance: 52,
        motionPreset: 'bouncy',
      }),
    );
    expect(result.value).toMatchObject({
      status: 'packed',
      cutoutMethod: 'skia_backdrop',
      qaImageId: null,
      hasTransparency: true,
      effectiveFrameStyle: 'bare',
      motionPreset: 'bouncy',
    });
    expect(result.artifacts).toHaveLength(1);
  });
});
