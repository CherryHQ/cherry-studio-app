import { Spinner, type SpinnerSize } from '@ui/components/loading/spinner';
import { MenuInteraction } from '@ui/components/menu/menu-interaction';
import { type PressHapticIntent, triggerHaptic } from '@ui/haptics';
import { pressMotion } from '@ui/motion/tokens';
import { cn } from '@ui/utils/cn';
import {
  cloneElement,
  createContext,
  type ReactElement,
  type ReactNode,
  type Ref,
  use,
} from 'react';
import {
  Pressable,
  Text,
  type PressableProps,
  type TextProps,
  type TextInstance,
  View,
  type ViewInstance,
} from 'react-native';
import {
  Pressable as GesturePressable,
  type PressableEvent as GesturePressableEvent,
  type PressableProps as GesturePressableProps,
} from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import {
  type ButtonHitSlopSize,
  type ButtonTouchTarget,
  resolveButtonHitSlop,
} from '../button-hit-slop';
import { useTactilePress } from '../use-tactile-press';

export type ButtonVariant = 'default' | 'destructive' | 'ghost' | 'link' | 'secondary';
export type ButtonShape = 'pill' | 'rounded';
export type ButtonSize = ButtonHitSlopSize;

export type ButtonProps = Omit<PressableProps, 'children' | 'className' | 'style'> & {
  children?: ReactNode;
  /** Acknowledges a committed press. The operation owner signals its outcome. */
  haptic?: PressHapticIntent | false;
  icon?: ReactElement<{ className?: string }>;
  loading?: boolean;
  ref?: Ref<ViewInstance>;
  shape?: ButtonShape;
  size?: ButtonSize;
  /** Extend the touch area to 44 points for a control or an inline text role. */
  touchTarget?: ButtonTouchTarget;
  /** Applies an underline to the `link` variant when legal/inline emphasis requires it. */
  underline?: boolean;
  variant?: ButtonVariant;
};

export type ButtonLabelProps = Omit<TextProps, 'className' | 'style'> & {
  ref?: Ref<TextInstance>;
};

// Clearing borderWidth passes NaN into Android's rounded overflow clipping and hides children.
// Keep an explicit zero when switching away from a bordered variant (react-native#54217).
const surfaceBaseStyles = 'flex-row items-center justify-center overflow-hidden border-0';

const shapeStyles: Record<ButtonShape, string> = {
  pill: 'rounded-full',
  rounded: 'rounded-xl border-continuous',
};

export const buttonSizeStyles: Record<
  ButtonSize,
  { icon: string; iconOnly: string; label: string; root: string; spinner: SpinnerSize }
> = {
  default: {
    icon: 'size-5',
    iconOnly: 'min-h-11 min-w-11 p-2.5',
    label: 'text-base',
    root: 'min-h-11 gap-2 px-4 py-2.5',
    spinner: 'sm',
  },
  inline: {
    icon: 'size-4',
    iconOnly: 'p-1.5',
    label: 'text-sm',
    root: 'gap-1 px-0 py-1',
    spinner: 'sm',
  },
  lg: {
    icon: 'size-5',
    iconOnly: 'min-h-12 min-w-12 p-3',
    label: 'text-base font-semibold',
    root: 'min-h-12 min-w-12 gap-2.5 px-5 py-3',
    spinner: 'default',
  },
  sm: {
    icon: 'size-4',
    iconOnly: 'p-2',
    label: 'text-sm',
    root: 'min-h-9 gap-1.5 px-3.5 py-2',
    spinner: 'sm',
  },
  xs: {
    icon: 'size-4',
    iconOnly: 'p-1.5',
    label: 'text-sm',
    root: 'gap-1 px-2.5 py-1.5',
    spinner: 'sm',
  },
};

export const buttonVariantStyles: Record<
  ButtonVariant,
  { label: string; root: string; shadow?: string }
> = {
  default: {
    label: 'text-background',
    root: 'bg-foreground',
    shadow: 'shadow-xs',
  },
  destructive: {
    label: 'text-destructive-foreground',
    root: 'bg-destructive',
    shadow: 'shadow-xs',
  },
  ghost: {
    label: 'text-foreground',
    root: 'bg-transparent shadow-none',
  },
  link: {
    label: 'text-link',
    root: 'bg-transparent shadow-none',
  },
  secondary: {
    label: 'text-foreground',
    root: 'bg-secondary shadow-none',
  },
};

const ButtonVariantContext = createContext<ButtonVariant>('default');
const ButtonSizeContext = createContext<ButtonSize>('default');
const ButtonUnderlineContext = createContext<boolean>(false);

function resolveButtonPressScale(variant: ButtonVariant): number {
  return variant === 'link' ? 1 : pressMotion.scale;
}

function resolvePressedSurfaceClass(variant: ButtonVariant, pressed: boolean): string | undefined {
  if (!pressed) {
    return undefined;
  }
  switch (variant) {
    case 'secondary':
      return 'bg-secondary-active';
    case 'ghost':
      return 'bg-secondary';
    case 'default':
    case 'destructive':
      return 'opacity-90';
    case 'link':
      return 'opacity-65';
  }
}

export function ButtonLabel({ ref, ...props }: ButtonLabelProps) {
  const variant = use(ButtonVariantContext);
  const size = use(ButtonSizeContext);
  const underline = use(ButtonUnderlineContext);

  return (
    <Text
      {...props}
      className={cn(
        'min-w-0 shrink text-center font-medium',
        buttonSizeStyles[size].label,
        buttonVariantStyles[variant].label,
        variant === 'link' && underline && 'underline',
      )}
      ref={ref}
    />
  );
}

ButtonLabel.displayName = 'Button.Label';

function toGestureHandler<Event>(
  handler: ((event: Event) => unknown) | null | undefined,
): ((event: GesturePressableEvent) => void) | undefined {
  return handler
    ? (event) => {
        handler(event as unknown as Event);
      }
    : undefined;
}

export function ButtonRoot({
  accessibilityRole = 'button',
  accessibilityState,
  children,
  disabled = false,
  haptic,
  hitSlop,
  touchTarget,
  icon,
  loading = false,
  onPress,
  onPressIn,
  onPressOut,
  ref,
  shape,
  size = 'default',
  underline = false,
  variant = 'default',
  ...props
}: ButtonProps) {
  const shouldUseNativePresses = use(MenuInteraction)?.shouldUseNativePresses === true;
  const resolvedShape: ButtonShape = shape ?? (size === 'lg' ? 'pill' : 'rounded');
  const isDisabled = disabled || loading;
  const hasPressInteraction = Boolean(onPress || onPressIn || onPressOut);
  const {
    animatedStyle,
    handlePressIn: handleTactilePressIn,
    handlePressOut: handleTactilePressOut,
  } = useTactilePress({
    disabled: isDisabled || !hasPressInteraction,
    scaleTo: resolveButtonPressScale(variant),
  });
  const isIconOnly = icon !== undefined && children == null;
  const resolvedHitSlop = resolveButtonHitSlop({
    children,
    hitSlop,
    icon,
    size,
    touchTarget,
  });
  const labelStyle = useResolveClassNames(buttonVariantStyles[variant].label);
  const spinnerColor = typeof labelStyle.color === 'string' ? labelStyle.color : undefined;
  const iconElement = icon
    ? cloneElement(icon, {
        className: cn(
          buttonSizeStyles[size].icon,
          buttonVariantStyles[variant].label,
          icon.props.className,
        ),
      })
    : null;
  const mergedAccessibilityState = {
    ...accessibilityState,
    ...(isDisabled ? { disabled: true } : {}),
    // Android can retain the previous busy description when the key is omitted.
    busy: loading || accessibilityState?.busy || false,
  };
  const content = (
    <>
      {loading ? (
        <Spinner
          accessibilityElementsHidden
          color={spinnerColor}
          importantForAccessibility="no"
          size={buttonSizeStyles[size].spinner}
        />
      ) : null}
      {!loading ? iconElement : null}
      {typeof children === 'string' || typeof children === 'number' ? (
        <ButtonLabel>{children}</ButtonLabel>
      ) : (
        children
      )}
    </>
  );

  const renderSurface = (pressed: boolean, interactionClassName?: string) => {
    const { root, shadow } = buttonVariantStyles[variant];
    const surfaceClassName = cn(
      surfaceBaseStyles,
      root,
      shapeStyles[resolvedShape],
      buttonSizeStyles[size].root,
      isIconOnly ? buttonSizeStyles[size].iconOnly : undefined,
      !isDisabled && !shadow && resolvePressedSurfaceClass(variant, pressed),
    );

    return shadow ? (
      <Animated.View
        className={cn(
          shapeStyles[resolvedShape],
          root,
          shadow,
          !isDisabled && pressed && 'opacity-90',
          interactionClassName,
        )}
        style={animatedStyle}
      >
        <View className={surfaceClassName}>{content}</View>
      </Animated.View>
    ) : (
      <Animated.View className={cn(surfaceClassName, interactionClassName)} style={animatedStyle}>
        {content}
      </Animated.View>
    );
  };

  const handlePressIn: PressableProps['onPressIn'] = (event) => {
    handleTactilePressIn();
    onPressIn?.(event);
  };

  const handlePressOut: PressableProps['onPressOut'] = (event) => {
    handleTactilePressOut();
    onPressOut?.(event);
  };

  const handlePress: PressableProps['onPress'] | undefined = onPress
    ? (event) => {
        if (isDisabled) {
          return;
        }
        if (haptic === 'selection' || haptic === 'light' || haptic === 'medium') {
          triggerHaptic(haptic);
        }
        onPress(event);
      }
    : undefined;

  let control: ReactNode;
  if (shouldUseNativePresses) {
    const {
      blockNativeResponder: _blockNativeResponder,
      onHoverIn,
      onHoverOut,
      onLongPress,
      onPressMove: _onPressMove,
      ...gestureProps
    } = props;
    control = (
      <GesturePressable
        {...(gestureProps as Omit<GesturePressableProps, 'children' | 'style' | 'ref'>)}
        accessibilityRole={accessibilityRole}
        accessibilityState={mergedAccessibilityState}
        disabled={isDisabled}
        hitSlop={resolvedHitSlop as GesturePressableProps['hitSlop']}
        onHoverIn={toGestureHandler(onHoverIn)}
        onHoverOut={toGestureHandler(onHoverOut)}
        onLongPress={toGestureHandler(onLongPress)}
        onPress={toGestureHandler(handlePress)}
        onPressIn={hasPressInteraction ? toGestureHandler(handlePressIn) : undefined}
        onPressOut={hasPressInteraction ? toGestureHandler(handlePressOut) : undefined}
        ref={ref as GesturePressableProps['ref']}
      >
        {({ pressed }) =>
          // Uniwind's interactive selectors belong to RN Pressable. Keep disabled
          // opacity on the surface view when running inside native-press overlays.
          renderSurface(pressed, cn(isDisabled && 'opacity-40'))
        }
      </GesturePressable>
    );
  } else {
    control = (
      /* Keep Pressable outermost so hitSlop extends freely on Android without parent clipping. */
      <Pressable
        {...props}
        accessibilityRole={accessibilityRole}
        accessibilityState={mergedAccessibilityState}
        className="disabled:opacity-40"
        disabled={isDisabled}
        hitSlop={resolvedHitSlop}
        onPress={handlePress}
        onPressIn={hasPressInteraction ? handlePressIn : undefined}
        onPressOut={hasPressInteraction ? handlePressOut : undefined}
        ref={ref}
      >
        {({ pressed }) => renderSurface(pressed)}
      </Pressable>
    );
  }

  return (
    <ButtonVariantContext value={variant}>
      <ButtonSizeContext value={size}>
        <ButtonUnderlineContext value={underline}>{control}</ButtonUnderlineContext>
      </ButtonSizeContext>
    </ButtonVariantContext>
  );
}

ButtonRoot.displayName = 'Button';
