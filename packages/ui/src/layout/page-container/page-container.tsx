import { View } from 'react-native';

import { cn } from '../../utils';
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
  ...props
}: PageContainerProps) {
  return (
    <View {...props} className={cn(PAGE_GUTTER_CLASSES[gutter], flex && 'flex-1', className)} />
  );
}
