import type { SvgProps } from 'react-native-svg';
import { useResolveClassNames } from 'uniwind';

const DEFAULT_ICON_SIZE = 24;

function toDimension(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
}

export function useIconStyles({
  className,
  color,
  height,
  size,
  width,
}: Pick<SvgProps, 'color' | 'height' | 'width'> & {
  className?: string;
  size?: number | string;
}) {
  const styles = useResolveClassNames(className ?? '');
  return {
    width: width ?? size ?? toDimension(styles.width) ?? DEFAULT_ICON_SIZE,
    height: height ?? size ?? toDimension(styles.height) ?? DEFAULT_ICON_SIZE,
    color: color ?? (typeof styles.color === 'string' ? styles.color : undefined),
  };
}
