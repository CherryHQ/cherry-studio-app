import BotIcon from '@cherrystudio/app-icons/icons/bot';
import BrainIcon from '@cherrystudio/app-icons/icons/brain';
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ClockIcon from '@cherrystudio/app-icons/icons/clock';
import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import GaugeIcon from '@cherrystudio/app-icons/icons/gauge';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import LockIcon from '@cherrystudio/app-icons/icons/lock';
import ShieldIcon from '@cherrystudio/app-icons/icons/shield';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import XIcon from '@cherrystudio/app-icons/icons/x';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { useProductColorScheme } from '../../utils/use-theme-color';
import { Button } from '../button';
import { Image } from '../image';
import { Spinner } from '../loading/spinner';
import { SelectionIndicator } from '../selection-indicator';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { ActiveMark } from './usage';

export type OfferDualColor = Readonly<{
  light?: string;
  dark?: string;
}>;

export type OfferBackground = Readonly<{
  imageUrl?: string;
  color?: OfferDualColor;
  overlayOpacity?: number;
}>;

export type OfferHighlightIcon =
  | 'check'
  | 'sparkles'
  | 'shield'
  | 'cloud'
  | 'globe'
  | 'bot'
  | 'brain'
  | 'gauge'
  | 'clock'
  | 'lock';

export type OfferHighlightItem = Readonly<{
  icon?: OfferHighlightIcon;
  text: string;
}>;

const HIGHLIGHT_ICONS = {
  check: CheckIcon,
  sparkles: SparklesIcon,
  shield: ShieldIcon,
  cloud: CloudIcon,
  globe: GlobeIcon,
  bot: BotIcon,
  brain: BrainIcon,
  gauge: GaugeIcon,
  clock: ClockIcon,
  lock: LockIcon,
} as const;

function resolveOfferDualColor(
  color: OfferDualColor | undefined,
  scheme: 'light' | 'dark',
): string | undefined {
  if (!color) return undefined;
  return scheme === 'dark' ? (color.dark ?? color.light) : (color.light ?? color.dark);
}

type PageProps = {
  children: ReactNode;
  footer?: ReactNode;
  title: string;
  close: { label: string; onPress: () => void; testID?: string };
  background?: OfferBackground;
};
function PageChrome({
  children,
  footer,
  title,
  close,
  hasBgImage,
  resolvedBgColor,
}: Omit<PageProps, 'background'> & { hasBgImage: boolean; resolvedBgColor?: string }) {
  const insets = useSafeAreaInsets();
  const hasFooterBgOverride = Boolean(resolvedBgColor && !hasBgImage);

  return (
    <>
      <View className="w-full max-w-2xl flex-row items-center gap-2 self-center px-4 py-2">
        <Button
          accessibilityLabel={close.label}
          icon={<XIcon />}
          onPress={close.onPress}
          shape="pill"
          size="lg"
          testID={close.testID}
          variant="secondary"
        />
        <Text
          accessibilityRole="header"
          className="min-w-0 flex-1 text-center text-[17px] font-semibold text-foreground"
          numberOfLines={1}
        >
          {title}
        </Text>
        <View className="w-12 shrink-0" />
      </View>

      <ScrollView
        className="flex-1"
        contentContainerClassName="w-full max-w-2xl self-center gap-6 px-5 pb-8 pt-4"
        contentInsetAdjustmentBehavior="never"
      >
        {children}
      </ScrollView>

      {footer ? (
        <View
          className={
            hasBgImage ? 'bg-background/80 px-5 pt-2' : 'bg-card px-5 pt-2 dark:bg-background'
          }
          style={{
            ...(hasFooterBgOverride ? { backgroundColor: resolvedBgColor } : {}),
            paddingBottom: Math.max(insets.bottom, 12),
          }}
        >
          <View className="w-full max-w-2xl self-center">{footer}</View>
        </View>
      ) : (
        <View style={{ height: insets.bottom }} />
      )}
    </>
  );
}

function ThemedPage({
  background,
  children,
  footer,
  title,
  close,
}: PageProps & { background: OfferBackground }) {
  const insets = useSafeAreaInsets();
  const scheme = useProductColorScheme();
  const resolvedBgColor = resolveOfferDualColor(background.color, scheme);
  const hasBgImage = Boolean(background.imageUrl);
  const overlayOpacity = background.overlayOpacity ?? (hasBgImage ? 0.55 : 0);

  return (
    <View
      className="relative flex-1 bg-card dark:bg-background"
      style={{
        ...(resolvedBgColor ? { backgroundColor: resolvedBgColor } : {}),
        paddingTop: insets.top,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      {background.imageUrl ? (
        <Image
          accessibilityIgnoresInvertColors
          className="absolute inset-0 size-full"
          contentFit="cover"
          source={{ uri: background.imageUrl }}
        />
      ) : null}
      {hasBgImage && overlayOpacity > 0 ? (
        <View
          className="absolute inset-0 bg-background"
          pointerEvents="none"
          style={{ opacity: overlayOpacity }}
        />
      ) : null}
      <PageChrome
        close={close}
        footer={footer}
        hasBgImage={hasBgImage}
        resolvedBgColor={resolvedBgColor}
        title={title}
      >
        {children}
      </PageChrome>
    </View>
  );
}

function Page({ children, footer, title, close, background }: PageProps) {
  const insets = useSafeAreaInsets();
  if (background) {
    return (
      <ThemedPage background={background} close={close} footer={footer} title={title}>
        {children}
      </ThemedPage>
    );
  }
  return (
    <View
      className="flex-1 bg-card dark:bg-background"
      style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}
    >
      <PageChrome close={close} footer={footer} hasBgImage={false} title={title}>
        {children}
      </PageChrome>
    </View>
  );
}

type OfferTitleProps = {
  title: string;
  badge?: string;
  activeLabel?: string;
  price?: string;
  subtitle?: string;
  description?: string;
};
function Title({ title, badge, activeLabel, price, subtitle, description }: OfferTitleProps) {
  return (
    <ContentStack gap="compact">
      <Inline gap="control" wrap>
        <Text
          accessibilityRole="header"
          className="text-[28px] font-bold tracking-tight text-foreground"
        >
          {title}
        </Text>
        {badge ? (
          <View className="max-w-full rounded-full bg-brand/10 px-2.5 py-0.5">
            <Typography.Caption emphasis="medium" tone="brand" numberOfLines={1}>
              {badge}
            </Typography.Caption>
          </View>
        ) : null}
      </Inline>
      {activeLabel ? (
        <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
          <Inline gap="snug">
            <ActiveMark />
            <Text className="shrink text-sm leading-5 text-muted-foreground tabular-nums">
              {activeLabel}
            </Text>
          </Inline>
          {price ? (
            <Typography.Description emphasis="medium" format="numeric">
              {price}
            </Typography.Description>
          ) : null}
        </View>
      ) : subtitle ? (
        <Text className="text-sm leading-5 text-muted-foreground" numberOfLines={3}>
          {subtitle}
        </Text>
      ) : description ? (
        <Text className="text-xs leading-5 text-muted-foreground" numberOfLines={2}>
          {description}
        </Text>
      ) : null}
    </ContentStack>
  );
}
function Media({
  imageUrl,
  aspectRatio,
  caption,
}: {
  imageUrl: string;
  aspectRatio?: number;
  caption?: string;
}) {
  return (
    <ContentStack gap="snug">
      <View className="w-full overflow-hidden rounded-2xl bg-secondary">
        <Image
          accessibilityIgnoresInvertColors
          className="w-full"
          contentFit="cover"
          source={{ uri: imageUrl }}
          style={{ aspectRatio: aspectRatio ?? 16 / 9 }}
        />
      </View>
      {caption ? <Note>{caption}</Note> : null}
    </ContentStack>
  );
}

function Highlights({ items }: { items: readonly (string | OfferHighlightItem)[] }) {
  return (
    <ContentStack gap="group">
      {items.map((item) => {
        const entry: OfferHighlightItem = typeof item === 'string' ? { text: item } : item;
        const IconComponent = HIGHLIGHT_ICONS[entry.icon ?? 'check'] ?? CheckIcon;
        return (
          <Inline align="start" gap="control" key={`${entry.icon ?? 'check'}-${entry.text}`}>
            <View className="h-6.5 justify-center">
              <Glyph icon={IconComponent} size="control" tone="brand" />
            </View>
            <Text className="flex-1 text-[17px] font-medium leading-[26px] text-foreground">
              {entry.text}
            </Text>
          </Inline>
        );
      })}
    </ContentStack>
  );
}

type CtaProps = {
  children: string;
  disabled?: boolean;
  loading?: boolean;
  onPress: () => void;
  shape?: 'pill' | 'rounded';
  variant?: 'default' | 'secondary';
  backgroundColor?: OfferDualColor;
  textColor?: OfferDualColor;
  testID?: string;
};

function Cta({
  children,
  disabled = false,
  loading = false,
  onPress,
  shape = 'pill',
  variant = 'default',
  backgroundColor,
  textColor,
  testID,
}: CtaProps) {
  const scheme = useProductColorScheme();
  const resolvedBg = resolveOfferDualColor(backgroundColor, scheme);
  const resolvedText = resolveOfferDualColor(textColor, scheme);

  if (!resolvedBg && !resolvedText) {
    return (
      <Button
        disabled={disabled}
        loading={loading}
        onPress={onPress}
        shape={shape}
        size="lg"
        testID={testID}
        variant={variant}
      >
        {children}
      </Button>
    );
  }

  const isDisabled = disabled || loading;
  const shapeClass = shape === 'rounded' ? 'rounded-xl' : 'rounded-full';
  const surfaceClass = resolvedBg
    ? undefined
    : variant === 'secondary'
      ? 'bg-secondary'
      : 'bg-foreground';
  const labelColorClass = resolvedText
    ? undefined
    : variant === 'secondary'
      ? 'text-foreground'
      : 'text-background';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: isDisabled }}
      className={cn(
        'min-h-12 flex-row items-center justify-center gap-2.5 px-5 py-3 active:opacity-80',
        shapeClass,
        surfaceClass,
        isDisabled && 'opacity-50',
      )}
      disabled={isDisabled}
      onPress={onPress}
      style={resolvedBg ? { backgroundColor: resolvedBg } : undefined}
      testID={testID}
    >
      {loading ? <Spinner color={resolvedText ?? 'foreground'} size="default" /> : null}
      <Text
        className={cn('min-w-0 shrink text-center text-base font-semibold', labelColorClass)}
        style={resolvedText ? { color: resolvedText } : undefined}
      >
        {children}
      </Text>
    </Pressable>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <Text className="text-[13px] leading-5 text-muted-foreground">{children}</Text>;
}

type ConsentProps = {
  accessibilityLabel: string;
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
  controlTestID?: string;
  children: ReactNode;
};

/** Only the checkbox changes consent. Links in the text have their own targets. */
function Consent({
  checked,
  disabled,
  onPress,
  children,
  accessibilityLabel,
  controlTestID,
}: ConsentProps) {
  return (
    <Inline gap="compact">
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ checked, disabled }}
        className="min-h-11 items-center justify-center px-1 active:opacity-60"
        disabled={disabled}
        hitSlop={{ left: 6, right: 6 }}
        onPress={onPress}
        testID={controlTestID}
      >
        <SelectionIndicator control="checkbox" disabled={disabled} selected={checked} />
      </Pressable>
      <Typography.Compact fit="fill">{children}</Typography.Compact>
    </Inline>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <View className="flex-row flex-wrap items-center justify-center gap-x-2">{children}</View>;
}
type TextActionProps = {
  children: string;
  role?: 'button' | 'link';
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
  controlTestID?: string;
  standalone?: boolean;
};
function TextAction({
  children,
  role = 'button',
  disabled,
  busy,
  onPress,
  controlTestID,
  standalone,
}: TextActionProps) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ busy, disabled }}
      className={
        standalone
          ? 'self-center py-1 active:opacity-60'
          : 'min-h-9 justify-center active:opacity-60'
      }
      disabled={disabled}
      hitSlop={standalone ? 6 : 4}
      onPress={onPress}
      testID={controlTestID}
    >
      <Typography.Caption>{children}</Typography.Caption>
    </Pressable>
  );
}

export const Offer = Object.assign(Page, {
  Title,
  Media,
  Highlights,
  Cta,
  Note,
  Consent,
  Actions,
  TextAction,
});
