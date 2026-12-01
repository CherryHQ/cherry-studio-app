import { useIconStyles } from '@cherrystudio/app-icons';
import { type ComponentProps, type ReactElement } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

type SidebarExpandIconProps = ComponentProps<typeof Svg> & {
  className?: string;
  size?: number | string;
};

/** Exact React Native rendering of desktop's expand-sidebar glyph. */
export default function SidebarExpandIcon({
  accessible,
  className,
  color,
  height,
  size,
  stroke,
  style,
  width,
  ...props
}: SidebarExpandIconProps): ReactElement {
  const {
    width: resolvedWidth,
    height: resolvedHeight,
    color: styledColor,
  } = useIconStyles({
    className,
    color: stroke ?? color,
    height,
    size,
    width,
  });
  const resolvedColor = styledColor ?? 'currentColor';

  return (
    <Svg
      {...props}
      accessible={accessible ?? false}
      fill="none"
      height={resolvedHeight}
      style={style}
      viewBox="0 0 24 24"
      width={resolvedWidth}
    >
      <Rect height={16} rx={4} stroke={resolvedColor} strokeWidth={1.7} width={17} x={3.5} y={4} />
      <Path d="M9.5 5v14" stroke={resolvedColor} strokeLinecap="round" strokeWidth={1.7} />
    </Svg>
  );
}
