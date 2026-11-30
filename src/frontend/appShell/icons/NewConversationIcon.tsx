import { useIconStyles } from '@cherrystudio/app-icons';
import { type ComponentProps, type ReactElement } from 'react';
import Svg, { G, Path } from 'react-native-svg';

type NewConversationIconProps = ComponentProps<typeof Svg> & {
  className?: string;
  size?: number | string;
};

/** Exact React Native rendering of desktop's branded new-conversation glyph. */
export default function NewConversationIcon({
  accessible,
  className,
  color,
  height,
  size,
  stroke,
  style,
  width,
  ...props
}: NewConversationIconProps): ReactElement {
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
      stroke={resolvedColor}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.8}
      style={style}
      viewBox="0 0 24 24"
      width={resolvedWidth}
    >
      <G transform="translate(12 12) scale(1.1) translate(-12 -12)">
        <Path d="M13 4H6a2 2 0 0 0-2 2v13l4-3h10a2 2 0 0 0 2-2v-3" />
        <Path d="M18 3.5v5" />
        <Path d="M15.5 6h5" />
      </G>
    </Svg>
  );
}
