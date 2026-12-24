import {
  type ImageAnnotationItem,
  MAX_ANNOTATIONS,
  MAX_FREEHAND_POINTS,
  MAX_MOSAIC_BLOCK_RATIO,
  MAX_STROKE_WIDTH_RATIO,
  MAX_TEXT_ANNOTATION_LENGTH,
  MAX_TEXT_FONT_RATIO,
  MIN_MOSAIC_BLOCK_RATIO,
  MIN_STROKE_WIDTH_RATIO,
  MIN_TEXT_FONT_RATIO,
} from '@cherrystudio/ui/image-annotations';
import * as z from 'zod';

import { FileEntryIdSchema } from '@/shared/data/types/file';

const NormalizedUnitSchema = z.number().min(0).max(1);

const NormalizedPointSchema = z.strictObject({
  x: NormalizedUnitSchema,
  y: NormalizedUnitSchema,
});

const NormalizedRectSchema = z
  .strictObject({
    x: NormalizedUnitSchema,
    y: NormalizedUnitSchema,
    width: z.number().positive().max(1),
    height: z.number().positive().max(1),
  })
  .refine((rect) => rect.x + rect.width <= 1 + 1e-9 && rect.y + rect.height <= 1 + 1e-9);

const AnnotationIdSchema = z.string().min(1).max(64);
const AnnotationColorSchema = z.enum(['red', 'yellow', 'white', 'black']);
const StrokeWidthSchema = z.number().min(MIN_STROKE_WIDTH_RATIO).max(MAX_STROKE_WIDTH_RATIO);
const MosaicBlockSizeSchema = z.number().min(MIN_MOSAIC_BLOCK_RATIO).max(MAX_MOSAIC_BLOCK_RATIO);
const TextFontSizeSchema = z.number().min(MIN_TEXT_FONT_RATIO).max(MAX_TEXT_FONT_RATIO);

const FreehandAnnotationSchema = z.strictObject({
  id: AnnotationIdSchema,
  kind: z.literal('freehand'),
  color: AnnotationColorSchema,
  strokeWidth: StrokeWidthSchema,
  points: z.array(NormalizedPointSchema).min(1).max(MAX_FREEHAND_POINTS).readonly(),
});

const ArrowAnnotationSchema = z.strictObject({
  id: AnnotationIdSchema,
  kind: z.literal('arrow'),
  color: AnnotationColorSchema,
  strokeWidth: StrokeWidthSchema,
  start: NormalizedPointSchema,
  end: NormalizedPointSchema,
});

const RectAnnotationSchema = z.strictObject({
  id: AnnotationIdSchema,
  kind: z.literal('rect'),
  color: AnnotationColorSchema,
  strokeWidth: StrokeWidthSchema,
  rect: NormalizedRectSchema,
});

const MosaicBrushAnnotationSchema = z.strictObject({
  id: AnnotationIdSchema,
  kind: z.literal('mosaic'),
  style: z.enum(['pixelate', 'solid']),
  shape: z.literal('brush'),
  color: AnnotationColorSchema,
  strokeWidth: StrokeWidthSchema,
  blockSize: MosaicBlockSizeSchema,
  points: z.array(NormalizedPointSchema).min(1).max(MAX_FREEHAND_POINTS).readonly(),
});

const MosaicRectAnnotationSchema = z.strictObject({
  id: AnnotationIdSchema,
  kind: z.literal('mosaic'),
  style: z.enum(['pixelate', 'solid']),
  shape: z.literal('rect'),
  color: AnnotationColorSchema,
  blockSize: MosaicBlockSizeSchema,
  rect: NormalizedRectSchema,
});

const TextAnnotationSchema = z.strictObject({
  id: AnnotationIdSchema,
  kind: z.literal('text'),
  color: AnnotationColorSchema,
  fontSize: TextFontSizeSchema,
  position: NormalizedPointSchema,
  text: z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().min(1).max(MAX_TEXT_ANNOTATION_LENGTH)),
});

export const ImageAnnotationItemSchema = z.union([
  FreehandAnnotationSchema,
  ArrowAnnotationSchema,
  RectAnnotationSchema,
  MosaicBrushAnnotationSchema,
  MosaicRectAnnotationSchema,
  TextAnnotationSchema,
]);

type AssertExact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
// Keep the Zod output contract strictly synchronized with `@cherrystudio/ui/image-annotations`.
type _AssertImageAnnotationItemParity = AssertExact<
  z.output<typeof ImageAnnotationItemSchema>,
  ImageAnnotationItem
>;
const _assertImageAnnotationItemParity: _AssertImageAnnotationItemParity = true;
void _assertImageAnnotationItemParity;

/** Crop fractions and optional annotations address the bounding frame after rotation, mirroring and perspective. */
export const FileImageEditSchema = z.strictObject({
  crop: NormalizedRectSchema,
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  straighten: z.number().min(-45).max(45).default(0),
  horizontal: z.number().min(-45).max(45).default(0),
  vertical: z.number().min(-45).max(45).default(0),
  flipHorizontal: z.boolean().default(false),
  flipVertical: z.boolean().default(false),
  annotations: z.array(ImageAnnotationItemSchema).max(MAX_ANNOTATIONS).readonly().optional(),
});

export const EditFileImageInputSchema = FileImageEditSchema.extend({
  fileEntryId: FileEntryIdSchema,
});
export type ImageEditInput = z.input<typeof FileImageEditSchema>;
export type EditFileImageInput = z.input<typeof EditFileImageInputSchema>;

/** GIF and vector formats retain their ordinary preview, without destructive flattening. */
export function canEditFileImage(mediaType: string): boolean {
  return mediaType === 'image/jpeg' || mediaType === 'image/png' || mediaType === 'image/webp';
}
