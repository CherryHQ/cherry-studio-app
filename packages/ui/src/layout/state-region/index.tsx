import type { ComponentPropsWithRef } from 'react';
import { View } from 'react-native';

import { cn } from '../../utils/cn';
import { layoutGaps, type LayoutGap } from '../content-stack';

const spacing = {
  none: '',
  page: 'px-8 py-16',
  sheet: 'px-6 py-10',
  panel: 'p-6',
  card: 'p-4',
  picker: 'px-6 py-8',
  group: 'py-4',
  empty: 'py-12',
  status: 'min-h-24 items-center justify-center',
  row: 'px-6',
  wide: 'px-8',
  strip: 'px-4 py-2',
  progress: 'px-6 py-3',
  announcement: 'px-5 py-2',
  inset: 'px-5 py-4',
  section: 'py-8',
};

const placements = {
  indicator: 'h-16 items-center justify-center',
  flow: '',
  fill: 'flex-1 justify-center',
  screen: 'flex-1 justify-center bg-background',
  centeredScreen: 'flex-1 items-center justify-center bg-background',
  page: 'flex-1 bg-background',
  center: 'flex-1 items-center justify-center',
  conversation: 'flex-1 items-center justify-center bg-chat-background',
  listCard: 'mx-4 min-h-12 justify-center rounded-2xl bg-card',
  results: 'flex-1 justify-center pb-24',
  directory: 'min-h-48 flex-1 justify-center pb-24',
  card: 'w-full rounded-2xl bg-background',
  cover: 'absolute inset-0 items-center justify-center bg-background',
};

export type StateRegionProps = Omit<
  ComponentPropsWithRef<typeof View>,
  'className' | 'hitSlop' | 'style'
> & {
  gap?: LayoutGap;
  bottomInset?: number;
  placement?: keyof typeof placements;
  spacing?: keyof typeof spacing;
};

/** Preserve a loading, empty or recovery region's bounds as its contents change. */
export function StateRegion({
  bottomInset,
  gap,
  placement = 'flow',
  spacing: inset = 'page',
  ...props
}: StateRegionProps) {
  return (
    <View
      {...props}
      className={cn(placements[placement], spacing[inset], gap && layoutGaps[gap])}
      style={bottomInset === undefined ? undefined : { paddingBottom: bottomInset }}
    />
  );
}
