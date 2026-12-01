import type { LucideIcon as LucideNativeIcon, LucideProps } from 'lucide-react-native';
import type { ComponentType, ReactElement } from 'react';

import { useIconStyles } from './use-icon-styles';

export type LucideIconProps = LucideProps & {
  className?: string;
};

export type LucideIconComponent = ComponentType<LucideIconProps>;

/** Wraps one deep-imported Lucide component with the app's Uniwind icon contract. */
export function createIcon(Icon: LucideNativeIcon, displayName: string): LucideIconComponent {
  function LucideIcon({
    accessible,
    className,
    color,
    height,
    size,
    style,
    width,
    ...props
  }: LucideIconProps): ReactElement {
    const {
      width: resolvedWidth,
      height: resolvedHeight,
      color: resolvedColor,
    } = useIconStyles({
      className,
      color,
      height,
      size,
      width,
    });
    return (
      <Icon
        {...props}
        accessible={accessible ?? false}
        color={resolvedColor}
        height={resolvedHeight}
        style={style}
        width={resolvedWidth}
      />
    );
  }

  LucideIcon.displayName = displayName;

  return LucideIcon;
}
