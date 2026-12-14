import { View } from 'react-native';

import { cn } from '../../utils';
import { CONTENT_WIDTH_CLASSES } from '../content-width';
import type { PageContainerProps, PageGutter } from './page-container.types';

export const PAGE_GUTTER_CLASSES = {
  none: '',
  compact: 'px-3',
  default: 'px-4',
  wide: 'px-6',
} as const satisfies Record<PageGutter, string>;

export function PageContainer({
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
        surface === 'background' && 'bg-background',
        surface === 'card' && 'bg-card',
        maxWidth === 'full' ? 'w-full' : maxWidth && `mx-auto ${CONTENT_WIDTH_CLASSES[maxWidth]}`,
        className,
      )}
    />
  );
}
