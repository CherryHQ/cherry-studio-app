import type { ComponentPropsWithRef } from 'react';
import { View } from 'react-native';

import { cn } from '../../utils/cn';

export const layoutGaps = {
  detail: 'gap-0.5',
  tight: 'gap-1',
  snug: 'gap-1.5',
  compact: 'gap-2',
  control: 'gap-2.5',
  item: 'gap-3',
  wrapped: 'gap-x-3 gap-y-1',
  group: 'gap-4',
  panel: 'gap-5',
  section: 'gap-6',
  page: 'gap-8',
};

const alignments = {
  start: 'items-start',
  center: 'items-center',
  end: 'items-end',
  baseline: 'items-baseline',
  stretch: '',
};

const distributions = {
  center: 'justify-center',
  end: 'justify-end',
  between: 'justify-between',
};

const sizes = {
  fill: 'flex-1',
  remaining: 'min-w-0 flex-1',
  clipped: 'min-w-0 flex-1 overflow-hidden',
  viewport: 'min-h-0 flex-1',
  fixed: 'shrink-0',
  shrink: 'shrink',
  bounded: 'min-w-0',
  compress: 'min-w-0 shrink',
  fullWidth: 'w-full',
  full: 'size-full',
  contained: 'max-w-full',
  narrow: 'w-full max-w-xs',
  accessory: 'max-w-[45%] shrink',
  pairedAccessory: 'min-w-0 max-w-[45%] shrink-0',
};

export type LayoutGap = keyof typeof layoutGaps;

export type ContentStackProps = Omit<
  ComponentPropsWithRef<typeof View>,
  'className' | 'hitSlop' | 'style'
> & {
  align?: keyof typeof alignments;
  gap?: LayoutGap;
  justify?: keyof typeof distributions;
  size?: keyof typeof sizes;
};

export type InlineProps = ContentStackProps & { wrap?: boolean };

function flow({ align, gap, justify, size, ...props }: ContentStackProps, direction?: string) {
  return (
    <View
      {...props}
      className={cn(
        direction,
        align && alignments[align],
        justify && distributions[justify],
        size && sizes[size],
        gap && layoutGaps[gap],
      )}
    />
  );
}

/** A column owns the distance between its children, never a screen or card inset. */
export function ContentStack(props: ContentStackProps) {
  return flow(props);
}

/** Center single-line siblings by default. Use stretch for equal-height columns. */
export function Inline({ align = 'center', wrap, ...props }: InlineProps) {
  return flow({ ...props, align }, wrap ? 'flex-row flex-wrap' : 'flex-row');
}
