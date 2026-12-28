import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
  use,
  useState,
} from 'react';
import { Pressable, Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { cn } from '../../utils';
import { pressSurface } from '../../utils/press-surface';
import { PanelChevron } from '../disclosure/disclosure-chevron';
import { Image, type ImageProps } from '../image';
import { useIsInLockedGroup, useLocked } from '../locked/locked-context';
import { LockedMark } from '../locked/locked-mark';
import { LockedTrigger } from '../locked/locked-trigger';
import { SwitchIndicator } from '../switch/switch-indicator';
import { Typography } from '../typography';
import { SectionListHeader, SectionSeparator, SectionSlice } from './section-list';
import { SectionSurfaceContext, type SectionSurface } from './section-surface';
import type {
  SectionHeaderProps,
  SectionIdentityItemProps,
  SectionItemDensity,
  SectionItemProps,
  SectionProps,
  SectionRadioItemProps,
  SectionSelectItemProps,
  SectionSwitchItemProps,
} from './section.types';

type InternalSectionItemProps = SectionItemProps & {
  /** A locked row whose trailing control already carries the lock mark, such as a switch. */
  marksItself?: boolean;
  onPressedChange?: (isPressed: boolean) => void;
};

type InternalSectionRadioItemProps = SectionRadioItemProps & {
  onPressedChange?: (isPressed: boolean) => void;
};

type InternalSectionSelectItemProps = SectionSelectItemProps & {
  onPressedChange?: (isPressed: boolean) => void;
};

type InternalSectionSwitchItemProps = SectionSwitchItemProps & {
  onPressedChange?: (isPressed: boolean) => void;
};

function renderTextSlot(content: ReactNode, className?: string, numberOfLines?: number) {
  return typeof content === 'string' || typeof content === 'number' ? (
    <Text className={className} numberOfLines={numberOfLines}>
      {content}
    </Text>
  ) : (
    content
  );
}

function SectionHeader({ children, title, ...viewProps }: SectionHeaderProps) {
  const nested = useIsInLockedGroup();
  return (
    <View
      className={cn('min-h-10 flex-row items-center gap-3', nested && 'min-h-8 pt-2')}
      {...viewProps}
    >
      <View className="min-w-0 flex-1">
        {renderTextSlot(
          title,
          nested
            ? 'text-sm font-medium text-foreground-tertiary'
            : 'text-base font-semibold text-foreground',
        )}
      </View>
      {children !== undefined ? (
        <View className="shrink-0 items-center justify-center">{children}</View>
      ) : null}
    </View>
  );
}

const itemDensityStyles: Record<SectionItemDensity, string> = {
  compact: 'py-2',
  comfortable: 'py-4',
  default: 'py-3',
};

const itemInsetDensityStyles: Record<SectionItemDensity, string> = {
  compact: 'py-1.5',
  comfortable: 'py-3.5',
  default: 'py-2.5',
};

function SectionItem({
  accessibilityLabel,
  accessibilityRole,
  accessibilityState,
  children,
  density = 'default',
  description,
  destructive = false,
  disabled = false,
  inset = 'default',
  label,
  leading,
  locked,
  marksItself = false,
  onPress,
  onPressIn,
  onPressOut,
  onPressedChange,
  showChevron,
  testID,
  trailing,
  ...accessibilityProps
}: InternalSectionItemProps) {
  const sectionSurface = use(SectionSurfaceContext);
  // A scope locks only rows that edit something; rows without a press action just show a value.
  const isLocked = useLocked(locked) && (locked === true || onPress !== undefined);
  // A locked group names its owner once in its header, so its rows carry no mark of their own.
  const inLockedGroup = useIsInLockedGroup();
  const surface: SectionSurface = inLockedGroup ? 'card' : sectionSurface;
  const showsLockMark = isLocked && !marksItself && !inLockedGroup;
  const shouldShowChevron = showChevron && Boolean(onPress) && !isLocked;
  const resolvedAccessibilityLabel =
    accessibilityLabel ?? (typeof label === 'string' ? label : undefined);
  const resolvedAccessibilityState = {
    ...accessibilityState,
    disabled: disabled || accessibilityState?.disabled,
  };
  const rowClassName = cn(
    'min-h-10 flex-row items-center gap-3',
    inset === 'none' ? 'px-0' : 'px-4',
    itemDensityStyles[density],
    disabled && 'opacity-40',
  );
  const content =
    children !== undefined ? (
      <View className="min-w-0 flex-1">{children}</View>
    ) : (
      <>
        {leading ? <View className="shrink-0 items-center justify-center">{leading}</View> : null}
        <View className="min-w-0 flex-1 gap-1">
          {renderTextSlot(
            label,
            cn('text-base', destructive ? 'text-destructive' : 'text-foreground'),
          )}
          {description ? renderTextSlot(description, 'text-sm text-muted-foreground') : null}
        </View>
        {/* Shrinkable and capped, because a trailing value is often a
            variable-length string (a model id, a language name). The label side
            is `flex-1` off a zero basis, so it claims no width of its own and a
            long value would otherwise take the whole row, squeezing the label
            into a column of one character per line. Past this share of the row
            the value is the one that gives. Pair a text value with
            `numberOfLines` to get an ellipsis rather than a wrap. */}
        {trailing ? (
          <View className="min-w-0 max-w-[62%] shrink items-center justify-center">{trailing}</View>
        ) : null}
        {shouldShowChevron ? (
          <View className="shrink-0" testID="section-chevron">
            <ChevronRightIcon className="size-4 text-foreground-tertiary" />
          </View>
        ) : null}
        {showsLockMark ? (
          <View className="shrink-0" testID="section-locked-mark">
            <LockedMark />
          </View>
        ) : null}
      </>
    );

  if (isLocked) {
    return (
      <LockedTrigger
        accessibilityLabel={resolvedAccessibilityLabel}
        accessibilityValue={accessibilityProps.accessibilityValue}
        testID={testID}
      >
        <View className={rowClassName}>{content}</View>
      </LockedTrigger>
    );
  }

  if (onPress) {
    const surfaceSpec = surface === 'card' ? pressSurface.card : pressSurface.list;
    const innerPaddingX =
      inset === 'none' ? '-mx-1.5 px-1.5' : surface === 'card' ? 'px-2.5' : 'px-2';

    return (
      <Pressable
        {...accessibilityProps}
        accessibilityLabel={resolvedAccessibilityLabel}
        accessibilityRole={accessibilityRole ?? 'button'}
        accessibilityState={resolvedAccessibilityState}
        className={cn(
          inset === 'none' ? 'py-0.5' : surfaceSpec.itemInsetClassName,
          disabled && 'opacity-40',
        )}
        disabled={disabled}
        onPress={onPress}
        onPressIn={(event) => {
          onPressedChange?.(true);
          onPressIn?.(event);
        }}
        onPressOut={(event) => {
          onPressedChange?.(false);
          onPressOut?.(event);
        }}
        testID={testID}
      >
        {({ pressed }) => (
          <View
            className={cn(
              'min-h-9 flex-row items-center gap-3',
              innerPaddingX,
              itemInsetDensityStyles[density],
              surfaceSpec.itemRadiusClassName,
              pressed && 'bg-secondary',
            )}
            collapsable={false}
          >
            {content}
          </View>
        )}
      </Pressable>
    );
  }

  return (
    <View
      accessible={accessibilityProps.accessibilityValue ? true : undefined}
      {...accessibilityProps}
      accessibilityLabel={resolvedAccessibilityLabel}
      accessibilityRole={accessibilityRole}
      accessibilityState={resolvedAccessibilityState}
      className={rowClassName}
      testID={testID}
    >
      {content}
    </View>
  );
}

/** Accessory content is inert. A caller with a badge or status supplies its spoken meaning. */
function SectionIdentityItem({
  accessibilityLabel,
  description,
  label,
  labelAccessory,
  prominence = 'default',
  ...props
}: SectionIdentityItemProps & SectionItemPressProps) {
  const strong = prominence === 'strong';
  return (
    <SectionItem
      {...props}
      accessibilityLabel={accessibilityLabel ?? [label, description].filter(Boolean).join(', ')}
      description={
        description ? (
          <Typography.Description numberOfLines={1} tone={strong ? undefined : 'subtle'}>
            {description}
          </Typography.Description>
        ) : undefined
      }
      label={
        <View className="min-w-0 flex-row items-center gap-2">
          <Typography.Body
            className="min-w-0"
            emphasis={strong ? 'medium' : undefined}
            fit="shrink"
            numberOfLines={1}
          >
            {label}
          </Typography.Body>
          {labelAccessory}
        </View>
      }
    />
  );
}

function SectionRadioItem({ onPressedChange, selected, ...props }: InternalSectionRadioItemProps) {
  return (
    <SectionItem
      {...props}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPressedChange={onPressedChange}
      trailing={selected ? <CheckIcon className="size-5 text-foreground" /> : undefined}
    />
  );
}

function SectionSelectItem({
  onPressedChange,
  value,
  valueLeading,
  ...props
}: InternalSectionSelectItemProps) {
  const isLocked = useLocked(props.locked);
  return (
    <SectionItem
      {...props}
      accessibilityValue={
        props.accessibilityValue ??
        (typeof value === 'string' || typeof value === 'number'
          ? { text: String(value) }
          : undefined)
      }
      locked={isLocked}
      onPressedChange={onPressedChange}
      trailing={
        <View className="min-w-0 flex-row items-center justify-end gap-1">
          {valueLeading ? (
            <View className="shrink-0 items-center justify-center">{valueLeading}</View>
          ) : null}
          {renderTextSlot(value, 'min-w-0 shrink text-right text-base text-foreground', 1)}
          {isLocked ? null : (
            <ChevronDownIcon
              className="size-4 shrink-0 text-foreground-tertiary"
              testID="section-select-chevron"
            />
          )}
        </View>
      }
    />
  );
}

function SectionSwitchItem({
  disabled = false,
  locked,
  onPressedChange,
  onValueChange,
  value,
  ...props
}: InternalSectionSwitchItemProps) {
  const isLocked = useLocked(locked);
  return (
    <SectionItem
      {...props}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, ...(isLocked && { disabled: true }) }}
      disabled={disabled}
      locked={isLocked}
      marksItself
      onPress={() => {
        haptics.selection();
        onValueChange(!value);
      }}
      onPressedChange={onPressedChange}
      trailing={<SwitchIndicator disabled={disabled} locked={isLocked} value={value} />}
    />
  );
}

/**
 * A component that always renders exactly one `Section` item, such as a wrapper choosing between
 * two item kinds, sets `sectionItem = true` (as it would `displayName`) so the group treats it as
 * its own row: separators follow its press state. It must pass `onPressedChange` through to the
 * item it renders.
 */
export type SectionItemComponent = { sectionItem?: true };

/** An in-place disclosure. Keep the configured values readable when the rows are hidden. */
function SectionDisclosureItem({
  expanded,
  label,
  onPress,
  onPressedChange,
  summary,
  testID,
}: SectionItemPressProps & {
  expanded: boolean;
  label: string;
  onPress: () => void;
  summary: readonly [string, string];
  testID?: string;
}) {
  const values = expanded ? [] : summary.filter(Boolean);
  return (
    <SectionItem
      accessibilityLabel={label}
      accessibilityState={{ expanded }}
      accessibilityValue={values.length ? { text: values.join(' · ') } : undefined}
      label={<Typography.Body emphasis="medium">{label}</Typography.Body>}
      onPress={onPress}
      onPressedChange={onPressedChange}
      testID={testID}
      trailing={
        <View className="min-w-0 flex-row items-center gap-2">
          {values[0] ? (
            <Text className="min-w-0 shrink text-sm text-muted-foreground" numberOfLines={1}>
              {values[0]}
            </Text>
          ) : null}
          {values[1] ? (
            <>
              <Text className="text-sm text-muted-foreground">·</Text>
              <Text className="min-w-0 shrink text-sm text-muted-foreground" numberOfLines={1}>
                {values[1]}
              </Text>
            </>
          ) : null}
          <View className="size-6 shrink-0 items-center justify-center rounded-full bg-secondary">
            <PanelChevron expanded={expanded} />
          </View>
        </View>
      }
    />
  );
}

SectionDisclosureItem.sectionItem = true as const;

/** What `Section` passes to each row, including custom `sectionItem` rows. */
export type SectionItemPressProps = { onPressedChange?: (isPressed: boolean) => void };

function isSectionItemElement(
  child: ReactNode,
): child is ReactElement<
  | InternalSectionItemProps
  | InternalSectionRadioItemProps
  | InternalSectionSelectItemProps
  | InternalSectionSwitchItemProps
> {
  return (
    isValidElement<
      | InternalSectionItemProps
      | InternalSectionRadioItemProps
      | InternalSectionSelectItemProps
      | InternalSectionSwitchItemProps
    >(child) &&
    (child.type === SectionItem ||
      child.type === SectionIdentityItem ||
      child.type === SectionRadioItem ||
      child.type === SectionSelectItem ||
      child.type === SectionSwitchItem ||
      (child.type as SectionItemComponent).sectionItem === true)
  );
}

function hasLeadingContent(node: ReactNode): boolean {
  if (!isSectionItemElement(node)) return false;

  return (
    Boolean(node.props.leading) ||
    ((node.type as SectionItemComponent).sectionItem === true &&
      Children.toArray((node.props as { children?: ReactNode }).children).some(hasLeadingContent))
  );
}

function SectionRoot({
  children,
  className,
  contentClassName,
  padded,
  separators = true,
  footer,
  title,
  variant = 'grouped',
  ...viewProps
}: SectionProps) {
  const childNodes = Children.toArray(children);
  const headers = childNodes.filter(
    (child) => isValidElement<SectionHeaderProps>(child) && child.type === SectionHeader,
  );
  const rows = childNodes.filter(
    (child) => !(isValidElement<SectionHeaderProps>(child) && child.type === SectionHeader),
  );
  const [pressedIndex, setPressedIndex] = useState<number | null>(null);
  const hasLeading = rows.some(hasLeadingContent);
  // Inside a locked group the group's card holds every section, so a section adds only its rows.
  const nested = useIsInLockedGroup();
  const surface: SectionSurface = nested || variant === 'grouped' ? 'card' : 'plain';
  const showSeparators = variant === 'grouped' && separators && !padded;

  return (
    <View className={cn(nested ? 'pt-1' : 'gap-1', className)} {...viewProps}>
      {title !== undefined || headers.length > 0 ? (
        <View className={nested ? 'px-4' : 'px-3'}>
          {title !== undefined ? <SectionHeader title={title} /> : headers}
        </View>
      ) : null}
      <SectionSurfaceContext value={surface}>
        <View
          className={cn(
            !nested && variant === 'grouped'
              ? ['overflow-hidden bg-card', pressSurface.card.outerRadiusClassName]
              : 'bg-transparent',
            !nested && variant === 'grouped' && !padded && 'py-1',
            padded && 'p-4',
            contentClassName,
          )}
        >
          {rows.map((row, index) => {
            const key = isValidElement(row) && row.key != null ? row.key : index;

            return (
              <Fragment key={key}>
                {showSeparators && index > 0 ? (
                  <SectionSeparator
                    hidden={pressedIndex === index || pressedIndex === index - 1}
                    inset={hasLeading ? 'leading' : 'content'}
                  />
                ) : null}
                {isSectionItemElement(row)
                  ? cloneElement(row, {
                      onPressedChange: (isPressed: boolean) =>
                        setPressedIndex((currentIndex) =>
                          isPressed ? index : currentIndex === index ? null : currentIndex,
                        ),
                    })
                  : row}
              </Fragment>
            );
          })}
        </View>
      </SectionSurfaceContext>
      {footer && !nested
        ? renderTextSlot(
            footer,
            cn('mt-2 text-sm text-muted-foreground', variant === 'grouped' ? 'px-3' : 'px-4'),
          )
        : null}
    </View>
  );
}

SectionRoot.displayName = 'Section';
SectionHeader.displayName = 'Section.Header';
SectionItem.displayName = 'Section.Item';
SectionIdentityItem.displayName = 'Section.IdentityItem';
SectionRadioItem.displayName = 'Section.RadioItem';
SectionSelectItem.displayName = 'Section.SelectItem';
SectionSwitchItem.displayName = 'Section.SwitchItem';

function Facts({ children, grouped }: { children: ReactNode; grouped?: boolean }) {
  return grouped ? (
    <SectionRoot variant="plain" className="pb-3" contentClassName="gap-2">
      {children}
    </SectionRoot>
  ) : (
    <View className="gap-2 pb-3">{children}</View>
  );
}

function Block({ header, children }: { header: ReactNode; children: ReactNode }) {
  const nested = useIsInLockedGroup();
  return (
    <View className={nested ? 'gap-1 pt-3' : 'gap-3'}>
      <View className={nested ? 'px-4' : undefined}>{header}</View>
      {children}
    </View>
  );
}

function Feedback({ children }: { children: ReactNode }) {
  const nested = useIsInLockedGroup();
  return <View className={nested ? 'px-4 py-3' : undefined}>{children}</View>;
}

const fieldLayouts = {
  row: 'gap-4 px-4 pt-3 pb-2',
  prompt: 'gap-3 p-4',
  summary: 'gap-4 px-1',
};
function Fields({
  children,
  layout = 'row',
}: {
  children: ReactNode;
  layout?: keyof typeof fieldLayouts;
}) {
  return <View className={fieldLayouts[layout]}>{children}</View>;
}

function Note({ children, caption }: { children: ReactNode; caption?: boolean }) {
  return caption ? (
    <Typography.Caption className="px-3" align="center">
      {children}
    </Typography.Caption>
  ) : (
    <Typography.Description className="px-3">{children}</Typography.Description>
  );
}

function Callout({ children }: { children: ReactNode }) {
  return <View className="gap-3 rounded-2xl border-continuous bg-secondary p-5">{children}</View>;
}

function LeadingImage({ source }: Pick<ImageProps, 'source'>) {
  return (
    <Image cachePolicy="memory-disk" className="size-5" contentFit="contain" source={source} />
  );
}

function Value({
  children,
  size,
  tone = 'muted',
}: {
  children: ReactNode;
  size?: 'body' | 'inherit';
  tone?: 'muted' | 'default' | 'successContrast' | 'destructive';
}) {
  const Label = size === 'body' ? Typography.Body : Typography.Span;
  return (
    <Label fit="compress" align="right" tone={tone} numberOfLines={1}>
      {children}
    </Label>
  );
}

export const Section = Object.assign(SectionRoot, {
  /** Initial drag slots for a label plus a description, replaced by each measured height. */
  estimatedDescriptionHeight: 68,
  Note,
  LeadingImage,
  Value,
  Block,
  Feedback,
  Fields,
  Callout,
  Facts,
  Header: SectionHeader,
  DisclosureItem: SectionDisclosureItem,
  IdentityItem: SectionIdentityItem,
  Item: SectionItem,
  ListHeader: SectionListHeader,
  Separator: SectionSeparator,
  Slice: SectionSlice,
  RadioItem: SectionRadioItem,
  SelectItem: SectionSelectItem,
  SwitchItem: SectionSwitchItem,
});

export type {
  SectionSeparatorProps,
  SectionListHeaderProps,
  SectionSliceProps,
} from './section-list';
export type {
  SectionHeaderProps,
  SectionIdentityItemProps,
  SectionItemProps,
  SectionItemDensity,
  SectionProps,
  SectionRadioItemProps,
  SectionSelectItemProps,
  SectionSwitchItemProps,
  SectionVariant,
} from './section.types';
