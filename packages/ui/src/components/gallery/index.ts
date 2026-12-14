import { GalleryForm } from './form';
import { GalleryGrid } from './grid';
import { GalleryStage } from './stage';
import { GalleryStrip } from './strip';

export const Gallery = Object.assign(GalleryGrid, {
  Strip: GalleryStrip,
  Stage: GalleryStage,
  Form: GalleryForm,
});
export type { GalleryCardProps } from './card';
export type { GalleryOrigin } from './strip';
export type { GalleryCell } from './mosaic';
export type { GalleryStageHandle, GalleryStageItem } from './stage';
