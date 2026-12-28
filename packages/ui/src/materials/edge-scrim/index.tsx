import { LinearGradient } from 'expo-linear-gradient';
import { useResolveClassNames, withUniwind } from 'uniwind';

import type { EdgeScrimProps } from './edge-scrim.types';

const StyledGradient = withUniwind(LinearGradient);
const TOP = { x: 0.5, y: 0 };
const BOTTOM = { x: 0.5, y: 1 };
const LEFT = { x: 0, y: 0.5 };
const RIGHT = { x: 1, y: 0.5 };
const DIRECTIONS = {
  'top-to-bottom': { start: TOP, end: BOTTOM },
  'bottom-to-top': { start: BOTTOM, end: TOP },
  'left-to-right': { start: LEFT, end: RIGHT },
  'right-to-left': { start: RIGHT, end: LEFT },
};

function DefaultEdgeScrim({
  color,
  transparentColor,
  direction = 'top-to-bottom',
  start = DIRECTIONS[direction].start,
  end = DIRECTIONS[direction].end,
  pointerEvents = 'none',
  ...props
}: Omit<EdgeScrimProps, 'colors'>) {
  const { backgroundColor } = useResolveClassNames('bg-background');
  const { backgroundColor: clearBackground } = useResolveClassNames('bg-background/0');
  const clear = transparentColor ?? (color == null ? clearBackground : undefined) ?? 'transparent';

  return (
    <StyledGradient
      {...props}
      colors={[color ?? backgroundColor ?? 'transparent', clear]}
      end={end}
      pointerEvents={pointerEvents}
      start={start}
    />
  );
}

export function EdgeScrim({
  colors,
  color,
  transparentColor,
  direction = 'top-to-bottom',
  start = DIRECTIONS[direction].start,
  end = DIRECTIONS[direction].end,
  pointerEvents = 'none',
  ...props
}: EdgeScrimProps) {
  if (colors) {
    return (
      <StyledGradient
        {...props}
        colors={colors}
        end={end}
        pointerEvents={pointerEvents}
        start={start}
      />
    );
  }

  return (
    <DefaultEdgeScrim
      {...props}
      color={color}
      direction={direction}
      end={end}
      pointerEvents={pointerEvents}
      start={start}
      transparentColor={transparentColor}
    />
  );
}

export type { EdgeScrimDirection, EdgeScrimProps } from './edge-scrim.types';
