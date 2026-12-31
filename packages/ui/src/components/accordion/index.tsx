import { createContext, use, useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptics } from '../../haptics';
import { pressMotion } from '../../motion/tokens';
import { cn } from '../../utils/cn';
import { pressSurface } from '../../utils/press-surface';
import { useTactilePress } from '../button/use-tactile-press';
import { DisclosureChevron } from '../disclosure/disclosure-chevron';
import { DisclosureContent } from '../disclosure/disclosure-content';
import type {
  AccordionContentProps,
  AccordionItemProps,
  AccordionProps,
  AccordionTriggerProps,
  AccordionVariant,
} from './accordion.types';

type AccordionContextValue = {
  isExpanded: (itemValue: string) => boolean;
  toggleItem: (itemValue: string) => void;
  variant: AccordionVariant;
};

type AccordionItemContextValue = {
  disabled: boolean;
  expanded: boolean;
  value: string;
};

const AccordionContext = createContext<AccordionContextValue | null>(null);
const AccordionItemContext = createContext<AccordionItemContextValue | null>(null);

function useAccordionContext() {
  const ctx = use(AccordionContext);
  if (!ctx) {
    throw new Error('Accordion compound components must be rendered inside Accordion.');
  }
  return ctx;
}

function useAccordionItemContext() {
  const ctx = use(AccordionItemContext);
  if (!ctx) {
    throw new Error(
      'Accordion.Trigger and Accordion.Content must be rendered inside Accordion.Item.',
    );
  }
  return ctx;
}

const EMPTY_VALUES: readonly string[] = [];

function AccordionRoot(props: AccordionProps) {
  const { children, onValueChange, testID, type = 'single', variant = 'tiles' } = props;
  const isMultiple = type === 'multiple';
  const collapsible = props.type === 'multiple' ? true : (props.collapsible ?? true);

  const [uncontrolledSingle, setUncontrolledSingle] = useState<string | null>(
    props.type === 'multiple' ? null : (props.defaultValue ?? null),
  );
  const [uncontrolledMultiple, setUncontrolledMultiple] = useState<readonly string[]>(
    props.type === 'multiple' ? (props.defaultValue ?? []) : [],
  );

  const isControlled = props.value !== undefined;

  const activeSingle = !isMultiple
    ? isControlled
      ? (props.value ?? null)
      : uncontrolledSingle
    : null;
  const activeMultiple = useMemo(
    () =>
      isMultiple
        ? isControlled
          ? ((props.value as readonly string[] | undefined) ?? EMPTY_VALUES)
          : uncontrolledMultiple
        : EMPTY_VALUES,
    [isControlled, isMultiple, props.value, uncontrolledMultiple],
  );

  const isExpanded = useCallback(
    (itemValue: string) =>
      isMultiple ? activeMultiple.includes(itemValue) : activeSingle === itemValue,
    [activeMultiple, activeSingle, isMultiple],
  );

  const toggleItem = useCallback(
    (itemValue: string) => {
      if (isMultiple) {
        const exists = activeMultiple.includes(itemValue);
        const next = exists
          ? activeMultiple.filter((entry) => entry !== itemValue)
          : [...activeMultiple, itemValue];
        haptics.selection();
        if (!isControlled) {
          setUncontrolledMultiple(next);
        }
        (onValueChange as ((value: readonly string[]) => void) | undefined)?.(next);
        return;
      }

      const isCurrentlyOpen = activeSingle === itemValue;
      if (isCurrentlyOpen && !collapsible) {
        return;
      }
      haptics.selection();
      const next = isCurrentlyOpen ? null : itemValue;
      if (!isControlled) {
        setUncontrolledSingle(next);
      }
      (onValueChange as ((value: string | null) => void) | undefined)?.(next);
    },
    [activeMultiple, activeSingle, collapsible, isControlled, isMultiple, onValueChange],
  );

  const contextValue = useMemo<AccordionContextValue>(
    () => ({ isExpanded, toggleItem, variant }),
    [isExpanded, toggleItem, variant],
  );

  return (
    <AccordionContext value={contextValue}>
      <View className={variant === 'pills' ? 'gap-2.5' : 'gap-2'} testID={testID}>
        {children}
      </View>
    </AccordionContext>
  );
}

AccordionRoot.displayName = 'Accordion';

function AccordionItem({ children, disabled = false, step, testID, value }: AccordionItemProps) {
  const { isExpanded, variant } = useAccordionContext();
  const expanded = isExpanded(value);
  const itemContext = useMemo<AccordionItemContextValue>(
    () => ({ disabled, expanded, value }),
    [disabled, expanded, value],
  );

  if (variant === 'inline') {
    return (
      <AccordionItemContext value={itemContext}>
        <View testID={testID} className={cn(step && 'flex-row gap-3', disabled && 'opacity-45')}>
          {step ? (
            <View className="items-center pt-2.5" accessible={false} pointerEvents="none">
              <View
                className={cn(
                  'size-6 items-center justify-center rounded-full',
                  expanded ? 'bg-foreground' : 'border border-border-strong',
                )}
              >
                <Text
                  maxFontSizeMultiplier={1.4}
                  className={cn(
                    'font-medium text-xs tabular-nums',
                    expanded ? 'text-background' : 'text-muted-foreground',
                  )}
                >
                  {step.number}
                </Text>
              </View>
              {step.connected ? (
                <View className="-mb-3 mt-1.5 w-px flex-1 bg-border-strong" />
              ) : null}
            </View>
          ) : null}
          {step ? <View className="min-w-0 flex-1">{children}</View> : children}
        </View>
      </AccordionItemContext>
    );
  }
  if (variant === 'pills') {
    return (
      <AccordionItemContext value={itemContext}>
        {/* Keep shadow outside overflow-hidden so iOS shadows remain visible, and keep one stable host around children. */}
        <View
          className={cn(
            'relative border bg-card border-continuous shadow-xs shadow-constant-black/5 dark:shadow-constant-black/35',
            expanded ? 'rounded-3xl border-border-strong' : 'rounded-2xl border-border-subtle',
            disabled && 'opacity-45',
          )}
          testID={testID}
        >
          <View
            className={cn(
              'overflow-hidden border-continuous',
              expanded ? 'rounded-3xl' : 'rounded-2xl',
            )}
          >
            {children}
          </View>
        </View>
      </AccordionItemContext>
    );
  }

  return (
    <AccordionItemContext value={itemContext}>
      <View
        className={cn(
          'overflow-hidden rounded-2xl border bg-card border-continuous',
          expanded ? 'border-border-strong shadow-xs' : 'border-border',
          disabled && 'opacity-45',
        )}
        testID={testID}
      >
        {children}
      </View>
    </AccordionItemContext>
  );
}

AccordionItem.displayName = 'Accordion.Item';

function AccordionTrigger({ children, subtitle, testID }: AccordionTriggerProps) {
  const { toggleItem, variant } = useAccordionContext();
  const { disabled, expanded, value } = useAccordionItemContext();
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    disabled,
    scaleTo: pressMotion.subtleScale,
  });
  const highlightRadiusClassName =
    variant === 'pills' && expanded
      ? pressSurface.panel.itemRadiusClassName
      : pressSurface.card.itemRadiusClassName;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || undefined, expanded }}
      className={
        variant === 'inline'
          ? 'min-h-11 justify-center'
          : cn('min-h-12', pressSurface.card.containerPaddingClassName)
      }
      disabled={disabled}
      onPress={() => toggleItem(value)}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      testID={testID}
    >
      {({ pressed }) => (
        <View
          className={cn(highlightRadiusClassName, pressed && 'bg-secondary/60')}
          collapsable={false}
        >
          <Animated.View
            className={cn(
              'min-h-9 flex-row items-center justify-between gap-3',
              variant !== 'inline' && 'px-2.5 py-1.5',
            )}
            style={animatedStyle}
          >
            <View className="min-w-0 flex-1 gap-0.5">
              {typeof children === 'string' || typeof children === 'number' ? (
                <Text
                  className={
                    variant === 'inline'
                      ? 'font-medium text-sm text-muted-foreground'
                      : 'font-medium text-base text-foreground'
                  }
                >
                  {children}
                </Text>
              ) : (
                children
              )}
              {subtitle ? (
                <Text className="text-xs text-muted-foreground" numberOfLines={2}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <DisclosureChevron expanded={expanded} />
          </Animated.View>
        </View>
      )}
    </Pressable>
  );
}

AccordionTrigger.displayName = 'Accordion.Trigger';

function AccordionContent({ children, testID }: AccordionContentProps) {
  const { expanded } = useAccordionItemContext();
  const { variant } = useAccordionContext();

  return (
    <DisclosureContent testID={testID}>
      {expanded ? (
        <View
          className={variant === 'inline' ? 'pt-1' : 'border-t border-border-subtle px-4 pt-3 pb-4'}
        >
          {children}
        </View>
      ) : null}
    </DisclosureContent>
  );
}

AccordionContent.displayName = 'Accordion.Content';

export const Accordion = Object.assign(AccordionRoot, {
  Content: AccordionContent,
  Item: AccordionItem,
  Trigger: AccordionTrigger,
});

export type {
  AccordionContentProps,
  AccordionItemProps,
  AccordionMultipleProps,
  AccordionProps,
  AccordionSingleProps,
  AccordionTriggerProps,
  AccordionVariant,
} from './accordion.types';
