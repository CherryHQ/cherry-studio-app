import ClockIcon from '@cherrystudio/app-icons/icons/clock';
import type { PropsWithChildren, ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { layoutSpacing } from '../../layout/spacing';
import { cn } from '../../utils/cn';
import { pressSurface } from '../../utils/press-surface';
import { DisclosureChevron, DisclosureContent } from '../disclosure';
import { ScrollInteractionBoundary } from '../scroll-interaction';
import { TactilePressable, type TactilePressableProps } from '../tactile-pressable';
import { Typography } from '../typography';

function Page({
  children,
  testID,
  destination,
}: PropsWithChildren<{ testID?: string; destination?: boolean }>) {
  const { bottom } = useSafeAreaInsets();
  return (
    <ScrollInteractionBoundary>
      {(handlers) => (
        <ScrollView
          {...handlers}
          className={destination ? undefined : 'flex-1 bg-background'}
          testID={testID}
          contentContainerStyle={{
            paddingTop: layoutSpacing.listTopPadding,
            paddingBottom:
              bottom + (destination ? layoutSpacing.pageGutter : layoutSpacing.listBottomPadding),
          }}
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      )}
    </ScrollInteractionBoundary>
  );
}

function List({ children }: PropsWithChildren) {
  return <View className="gap-2 px-2">{children}</View>;
}

function Group({
  badge,
  children,
  expanded,
  onToggle,
  title,
  subtitle,
  testID,
  toggleTestID,
}: PropsWithChildren<{
  badge?: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  title: string;
  subtitle: string;
  testID?: string;
  toggleTestID?: string;
}>) {
  return (
    <View testID={testID}>
      <TactilePressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint={subtitle}
        accessibilityState={{ expanded }}
        className="py-0.5"
        onPress={onToggle}
        testID={toggleTestID}
      >
        {({ pressed }) => (
          <View
            className={cn(
              'flex-row items-center gap-3 px-3 py-2',
              pressSurface.list.itemRadiusClassName,
              pressed && 'bg-secondary',
            )}
            collapsable={false}
          >
            <View className="w-7 items-center">
              <ClockIcon className="size-4.75 text-foreground" />
            </View>
            <ContentStack gap="detail" size="remaining">
              <Typography.Body emphasis="medium" numberOfLines={1}>
                {title}
              </Typography.Body>
              <Typography.Caption numberOfLines={2}>{subtitle}</Typography.Caption>
            </ContentStack>
            {badge}
            <DisclosureChevron expanded={expanded} />
          </View>
        )}
      </TactilePressable>

      <DisclosureContent>{expanded ? <View>{children}</View> : null}</DisclosureContent>
    </View>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <View className="pt-2 pr-3 pb-1 pl-13">
      <Typography.Caption emphasis="medium" numberOfLines={1}>
        {children}
      </Typography.Caption>
    </View>
  );
}

function State({ children }: PropsWithChildren) {
  return typeof children === 'string' ? (
    <Text className="py-4 pl-13 text-muted-foreground text-sm">{children}</Text>
  ) : (
    <View className="py-4 pl-13">{children}</View>
  );
}

type ItemProps = Omit<
  TactilePressableProps,
  'children' | 'style' | 'className' | 'contentStyle' | 'contentClassName'
> & {
  title: string;
  description?: string;
  badge?: ReactNode;
  timestamp?: string;
  selected: boolean;
  interactive?: boolean;
};

/** Pass through link events and refs injected by the host router. */
function Item({
  title,
  description,
  badge,
  timestamp,
  selected,
  interactive = true,
  ...linkProps
}: ItemProps) {
  const time = timestamp ? <Typography.Caption>{timestamp}</Typography.Caption> : null;
  const rowContent = (pressed: boolean) => (
    <View
      className={cn(
        'flex-row items-start gap-3 px-3 py-2',
        pressSurface.list.itemRadiusClassName,
        interactive && (pressed || selected) && 'bg-secondary',
      )}
      collapsable={false}
    >
      <View className="w-7" />
      {badge || description ? (
        <ContentStack gap="detail" size="remaining">
          <Typography.Body numberOfLines={2}>{title}</Typography.Body>
          {description ? (
            <Typography.Caption numberOfLines={2}>{description}</Typography.Caption>
          ) : null}
          {badge || time ? (
            <Inline gap="wrapped" justify="between" wrap>
              {badge}
              {time}
            </Inline>
          ) : null}
        </ContentStack>
      ) : (
        <Inline gap="compact" size="remaining">
          <Typography.Body fit="remaining" numberOfLines={1}>
            {title}
          </Typography.Body>
          {time}
        </Inline>
      )}
    </View>
  );

  if (!interactive) {
    return (
      <View className="py-0.5" testID={linkProps.testID}>
        {rowContent(false)}
      </View>
    );
  }

  return (
    <TactilePressable
      accessibilityRole="link"
      {...linkProps}
      accessibilityState={{ selected }}
      className="py-0.5"
    >
      {({ pressed }) => rowContent(pressed)}
    </TactilePressable>
  );
}

export const SessionHistory = Object.assign(List, { Page, Group, SectionLabel, State, Item });
