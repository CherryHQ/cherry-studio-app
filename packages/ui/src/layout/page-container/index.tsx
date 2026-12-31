import { View } from 'react-native';

import { cn } from '../../utils/cn';
import { CONTENT_WIDTH_CLASSES } from '../content-width';
import type { PageContainerProps, PageGutter } from './page-container.types';

export const PAGE_GUTTER_CLASSES = {
  none: '',
  compact: 'px-3',
  default: 'px-4',
  wide: 'px-6',
} as const satisfies Record<PageGutter, string>;

const safeAreas = {
  bottom: 'pb-safe',
  sides: 'px-safe',
  sidesAndBottom: 'px-safe pb-safe',
  all: 'px-safe pt-safe pb-safe',
};

export function PageContainer({
  clip,
  safeArea,
  className,
  flex,
  gutter = 'default',
  maxWidth,
  surface,
  ...props
}: PageContainerProps) {
  return (
    <View
      {...props}
      className={cn(
        PAGE_GUTTER_CLASSES[gutter],
        flex && 'flex-1',
        clip && 'overflow-hidden',
        safeArea && safeAreas[safeArea],
        surface === 'background' && 'bg-background',
        surface === 'card' && 'bg-card',
        maxWidth === 'full' ? 'w-full' : maxWidth && `mx-auto ${CONTENT_WIDTH_CLASSES[maxWidth]}`,
        className,
      )}
    />
  );
}

export type { PageContainerProps, PageGutter } from './page-container.types';
