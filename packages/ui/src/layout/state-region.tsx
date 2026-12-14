import type { ComponentPropsWithRef } from 'react';
import { View } from 'react-native';

import { cn } from '../utils/cn';

const spacing = {
  page: 'px-8 py-16',
  sheet: 'px-6 py-10',
  panel: 'p-6',
  row: 'px-6',
  wide: 'px-8',
};

const placements = {
  flow: '',
  fill: 'flex-1 justify-center',
  screen: 'flex-1 justify-center bg-background',
  center: 'flex-1 items-center justify-center',
  cover: 'absolute inset-0 items-center justify-center bg-background',
};

export type StateRegionProps = Omit<ComponentPropsWithRef<typeof View>, 'className' | 'style'> & {
  placement?: keyof typeof placements;
  spacing?: keyof typeof spacing;
};

/** Preserve a loading, empty or recovery region's bounds as its contents change. */
export function StateRegion({
  placement = 'flow',
  spacing: inset = 'page',
  ...props
}: StateRegionProps) {
  return <View {...props} className={cn(placements[placement], spacing[inset])} />;
}
