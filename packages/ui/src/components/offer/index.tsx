import CheckIcon from '@cherrystudio/app-icons/icons/check';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { createContext, type ReactNode, use } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { Button } from '../button';
import { SelectionIndicator } from '../selection-indicator';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { ActiveMark } from './usage';

const OfferInertContext = createContext(false);

type PageProps = {
  children: ReactNode;
  footer?: ReactNode;
  /** Disables touch, keyboard focus, and assistive-technology access while a covering sheet is presented or closing. */
  inert?: boolean;
  title: string;
  close: { label: string; onPress: () => void; testID?: string };
};
function Page({ children, footer, inert = false, title, close }: PageProps) {
  const insets = useSafeAreaInsets();
  return (
    <OfferInertContext value={inert}>
      <View
        accessibilityElementsHidden={inert}
        className="flex-1 bg-card dark:bg-background"
        importantForAccessibility={inert ? 'no-hide-descendants' : 'auto'}
        pointerEvents={inert ? 'none' : 'auto'}
        style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}
      >
        <View className="w-full max-w-2xl flex-row items-center gap-2 self-center px-4 py-2">
          <Button
            accessibilityLabel={close.label}
            disabled={inert}
            focusable={!inert}
            icon={<XIcon />}
            onPress={() => {
              if (!inert) close.onPress();
            }}
            shape="pill"
            size="lg"
            tabIndex={inert ? -1 : undefined}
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
          scrollEnabled={!inert}
        >
          {children}
        </ScrollView>

        {footer ? (
          <View
            className="bg-card px-5 pt-2 dark:bg-background"
            style={{ paddingBottom: Math.max(insets.bottom, 12) }}
          >
            <View className="w-full max-w-2xl self-center">{footer}</View>
          </View>
        ) : (
          <View style={{ height: insets.bottom }} />
        )}
      </View>
    </OfferInertContext>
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
function Highlights({ items }: { items: readonly string[] }) {
  return (
    <ContentStack gap="group">
      {items.map((text) => (
        <Inline align="start" gap="control" key={text}>
          <View className="h-6.5 justify-center">
            <Glyph icon={CheckIcon} size="control" tone="brand" />
          </View>
          <Text className="flex-1 text-[17px] font-medium leading-[26px] text-foreground">
            {text}
          </Text>
        </Inline>
      ))}
    </ContentStack>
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
  const inert = use(OfferInertContext);
  const isDisabled = Boolean(disabled || inert);
  return (
    <Inline gap="compact">
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ checked, disabled: isDisabled }}
        className="min-h-11 items-center justify-center px-1 active:opacity-60"
        disabled={isDisabled}
        focusable={!isDisabled}
        hitSlop={{ left: 6, right: 6 }}
        onPress={() => {
          if (!isDisabled) onPress();
        }}
        tabIndex={isDisabled ? -1 : undefined}
        testID={controlTestID}
      >
        <SelectionIndicator control="checkbox" disabled={isDisabled} selected={checked} />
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
  const inert = use(OfferInertContext);
  const isDisabled = Boolean(disabled || inert);
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ busy, disabled: isDisabled }}
      className={
        standalone
          ? 'self-center py-1 active:opacity-60'
          : 'min-h-9 justify-center active:opacity-60'
      }
      disabled={isDisabled}
      focusable={!isDisabled}
      hitSlop={standalone ? 6 : 4}
      onPress={() => {
        if (!isDisabled) onPress();
      }}
      tabIndex={isDisabled ? -1 : undefined}
      testID={controlTestID}
    >
      <Typography.Caption>{children}</Typography.Caption>
    </Pressable>
  );
}

export const Offer = Object.assign(Page, { Title, Highlights, Note, Consent, Actions, TextAction });
