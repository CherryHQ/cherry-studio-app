import type { ImageEditorLabels } from '@cherrystudio/ui/components';
import type { TFunction } from 'i18next';

export function imageEditorLabels(t: TFunction, mode: 'edit' | 'crop' = 'edit'): ImageEditorLabels {
  return {
    cancel: t('common.cancel'),
    done: t('common.done'),
    title: mode === 'crop' ? t('imageEditor.aspect') : t('imageEditor.title'),
    loading: t('fileViewer.loading'),
    saving: t('imageEditor.saving'),
    reset: t('imageEditor.reset'),
    rotate: t('imageEditor.rotate'),
    undo: t('imageEditor.undo'),
    redo: t('imageEditor.redo'),
    aspect: t('imageEditor.aspect'),
    aspectRatio: t('imageEditor.aspectRatio'),
    direction: t('imageEditor.direction'),
    perspective: t('imageEditor.perspective'),
    compare: t('imageEditor.compare'),
    zero: t('imageEditor.zero'),
    increase: (label) => t('imageEditor.increase', { label }),
    decrease: (label) => t('imageEditor.decrease', { label }),
    free: t('imageEditor.free'),
    original: t('imageEditor.original'),
    screen: t('imageEditor.screen'),
    screenLandscape: t('imageEditor.screenLandscape'),
    straighten: t('imageEditor.straighten'),
    horizontal: t('imageEditor.horizontal'),
    vertical: t('imageEditor.vertical'),
    flipHorizontal: t('imageEditor.flipHorizontal'),
    flipVertical: t('imageEditor.flipVertical'),
    cropLeft: t('imageEditor.cropLeft'),
    cropRight: t('imageEditor.cropRight'),
    cropTop: t('imageEditor.cropTop'),
    cropBottom: t('imageEditor.cropBottom'),
  };
}
