import { createContext, use, useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { cn } from '../../utils';
import { DisclosureChevron } from '../disclosure/disclosure-chevron';
import { DisclosureContent } from '../disclosure/disclosure-content';
import { Surface } from '../surface';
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
  const { children, className, style, testID, variant = 'tiles' } = props;
  const isMultiple = props.type === 'multiple';
  const collapsible = !isMultiple ? (props.collapsible ?? true) : true;

  const [uncontrolledSingle, setUncontrolledSingle] = useState<string | null>(
    !isMultiple ? (props.defaultValue ?? null) : null,
  );
  const [uncontrolledMultiple, setUncontrolledMultiple] = useState<readonly string[]>(
    isMultiple ? (props.defaultValue ?? []) : [],
  );

  const isControlled = props.value !== undefined;

  const activeSingle = !isMultiple
    ? isControlled
      ? (props.value ?? null)
      : uncontrolledSingle
    : null;
  const activeMultiple = useMemo(
    () =>
      props.type === 'multiple'
        ? isControlled
          ? (props.value ?? EMPTY_VALUES)
          : uncontrolledMultiple
        : EMPTY_VALUES,
    [isControlled, props.type, props.value, uncontrolledMultiple],
  );

  const isExpanded = useCallback(
    (itemValue: string) =>
      isMultiple ? activeMultiple.includes(itemValue) : activeSingle === itemValue,
    [activeMultiple, activeSingle, isMultiple],
  );

  const toggleItem = useCallback(
    (itemValue: string) => {
      haptics.selection();
      if (props.type === 'multiple') {
        const exists = activeMultiple.includes(itemValue);
        const next = exists
          ? activeMultiple.filter((entry) => entry !== itemValue)
          : [...activeMultiple, itemValue];
        if (!isControlled) {
          setUncontrolledMultiple(next);
        }
        props.onValueChange?.(next);
        return;
      }

      const isCurrentlyOpen = activeSingle === itemValue;
      if (isCurrentlyOpen && !collapsible) {
        return;
      }
      const next = isCurrentlyOpen ? null : itemValue;
      if (!isControlled) {
        setUncontrolledSingle(next);
      }
      props.onValueChange?.(next);
    },
    [activeMultiple, activeSingle, collapsible, isControlled, props],
  );

  const contextValue = useMemo<AccordionContextValue>(
    () => ({ isExpanded, toggleItem, variant }),
    [isExpanded, toggleItem, variant],
  );

  return (
    <AccordionContext value={contextValue}>
      <View
        className={cn(variant === 'pills' ? 'gap-2.5' : 'gap-2', className)}
        style={style}
        testID={testID}
      >
        {children}
      </View>
    </AccordionContext>
  );
}

AccordionRoot.displayName = 'Accordion';

function AccordionItem({
  children,
  className,
  disabled = false,
  testID,
  value,
}: AccordionItemProps) {
  const { isExpanded, variant } = useAccordionContext();
  const expanded = isExpanded(value);
  const itemContext = useMemo<AccordionItemContextValue>(
    () => ({ disabled, expanded, value }),
    [disabled, expanded, value],
  );

  if (variant === 'pills') {
    return (
      <AccordionItemContext value={itemContext}>
        <Surface
          className={cn(
            'overflow-hidden shadow-xs shadow-constant-black/5 dark:shadow-constant-black/35',
            expanded && 'border-border-strong bg-card',
            disabled && 'opacity-45',
            className,
          )}
          shape={expanded ? 'card' : 'rounded'}
          testID={testID}
          tone={expanded ? 'default' : 'chrome'}
        >
          {children}
        </Surface>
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
          className,
        )}
        testID={testID}
      >
        {children}
      </View>
    </AccordionItemContext>
  );
}

AccordionItem.displayName = 'Accordion.Item';

function AccordionTrigger({ children, className, subtitle, testID }: AccordionTriggerProps) {
  const { toggleItem } = useAccordionContext();
  const { disabled, expanded, value } = useAccordionItemContext();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || undefined, expanded }}
      className={cn(
        'min-h-12 flex-row items-center justify-between gap-3 px-4 py-3 active:bg-secondary/60',
        className,
      )}
      disabled={disabled}
      onPress={() => toggleItem(value)}
      testID={testID}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        {typeof children === 'string' || typeof children === 'number' ? (
          <Text className="font-medium text-base text-foreground">{children}</Text>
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
    </Pressable>
  );
}

AccordionTrigger.displayName = 'Accordion.Trigger';

function AccordionContent({ children, className, testID }: AccordionContentProps) {
  const { expanded } = useAccordionItemContext();

  return (
    <DisclosureContent testID={testID}>
      {expanded ? (
        <View className={cn('border-t border-border-subtle px-4 pt-3 pb-4', className)}>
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
