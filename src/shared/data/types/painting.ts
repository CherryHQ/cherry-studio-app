import * as z from 'zod';

/** Open string supporting `'image' | 'video'` and future media types. */
export type CreationKind = 'image' | 'video' | (string & {});

export const CreationStatusSchema = z.enum(['succeeded', 'failed', 'canceled']);
export type CreationStatus = z.infer<typeof CreationStatusSchema>;

export const CreationMediaSlotsSchema = z.strictObject({
  firstFrame: z.string().optional(),
  lastFrame: z.string().optional(),
});
export type CreationMediaSlots = z.infer<typeof CreationMediaSlotsSchema>;

export const CreationAnnotationSchema = z.strictObject({
  id: z.number().int().positive(),
  text: z.string(),
  x: z.number(),
  y: z.number(),
});
export type CreationAnnotation = z.infer<typeof CreationAnnotationSchema>;

export const CreationAnnotationSnapshotSchema = z.strictObject({
  generalDraft: z.string(),
  items: z.array(CreationAnnotationSchema),
});
export type CreationAnnotationSnapshot = z.infer<typeof CreationAnnotationSnapshotSchema>;

export const PaintingFilesSchema = z.strictObject({
  input: z.array(z.string()),
  output: z.array(z.string()),
  slots: CreationMediaSlotsSchema.optional(),
});
export type PaintingFiles = z.infer<typeof PaintingFilesSchema>;

export const PaintingSchema = z.strictObject({
  annotations: CreationAnnotationSnapshotSchema.nullable(),
  boardId: z.string(),
  /** Human-written request when it differs from the model prompt; null otherwise. */
  brief: z.string().nullable(),
  canvasW: z.number().nullable(),
  canvasX: z.number().nullable(),
  canvasY: z.number().nullable(),
  createdAt: z.iso.datetime(),
  files: PaintingFilesSchema,
  groupId: z.string().nullable(),
  id: z.string(),
  kind: z.string().min(1),
  mode: z.string().nullable(),
  modelId: z.string().nullable(),
  orderKey: z.string().min(1),
  params: z.record(z.string(), z.unknown()),
  prompt: z.string(),
  providerId: z.string(),
  status: CreationStatusSchema.nullable(),
  updatedAt: z.iso.datetime(),
});

export type Painting = z.infer<typeof PaintingSchema>;

export const PaintingBoardSchema = z.strictObject({
  createdAt: z.iso.datetime(),
  /** The node the user last focused; may name a painting deleted since. */
  focusPaintingId: z.string().nullable(),
  id: z.string(),
  title: z.string(),
  updatedAt: z.iso.datetime(),
});

export type PaintingBoard = z.infer<typeof PaintingBoardSchema>;

/** One gallery entry: the board with what its cover needs, so the list stays one request. */
export const PaintingBoardSummarySchema = z.strictObject({
  board: PaintingBoardSchema,
  /** Output images across every receipt on the board, so the cover can say how many it leaves out. */
  imageCount: z.number().int().nonnegative(),
  paintingCount: z.number().int().nonnegative(),
  /** Newest first, at most {@link PAINTING_BOARD_RECENT_LIMIT}. */
  recentPaintings: z.array(PaintingSchema),
});

export type PaintingBoardSummary = z.infer<typeof PaintingBoardSummarySchema>;

export type Creation = Painting;
export type CreationBoard = PaintingBoard;
export type CreationBoardSummary = PaintingBoardSummary;
export type CreationFiles = PaintingFiles;

export const PAINTING_BOARD_RECENT_LIMIT = 4;

export type UpdatePaintingBoardDto = {
  focusPaintingId?: string | null;
  title?: string;
};

export const paintingFileRoles = ['input', 'output'] as const;
export type PaintingFileRole = (typeof paintingFileRoles)[number];
