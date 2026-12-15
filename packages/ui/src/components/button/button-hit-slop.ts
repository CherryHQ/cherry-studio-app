import { Platform, type PressableProps } from 'react-native';

export type ButtonHitSlopSize = 'default' | 'field' | 'footer' | 'inline' | 'lg' | 'sm' | 'xs';
export type ButtonTouchTarget = 'control' | 'body' | 'compact' | 'caption';

// Match the text line height plus the inline button's vertical padding at default scale.
// The control sizes already include their padding. Never change the visible box.
const inlineTouchInsets = { body: 6, compact: 8, caption: 9 } as const;

function buttonHitSlop(size: ButtonHitSlopSize, iconOnly: boolean, target?: ButtonTouchTarget) {
  if (target && target !== 'control') return inlineTouchInsets[target];
  if (size === 'xs') return 8;
  if (!target) return undefined;
  if (size === 'sm') return iconOnly ? 6 : 4;
  if (size === 'default' && iconOnly) return 2;
  return undefined;
}

export function resolveButtonHitSlop({
  children,
  hitSlop,
  icon,
  size = 'default',
  touchTarget,
}: {
  children?: unknown;
  hitSlop?: PressableProps['hitSlop'];
  icon?: unknown;
  size?: ButtonHitSlopSize;
  touchTarget?: ButtonTouchTarget;
}) {
  if (hitSlop !== undefined) return hitSlop;
  const resolvedSize = size === 'footer' && Platform.OS !== 'android' ? 'lg' : size;
  const isIconOnly = icon !== undefined && children == null;
  return buttonHitSlop(resolvedSize, isIconOnly, touchTarget);
}
