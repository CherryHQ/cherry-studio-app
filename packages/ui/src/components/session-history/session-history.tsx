import ClockIcon from '@cherrystudio/app-icons/icons/clock';
import type { PropsWithChildren } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack } from '../../layout/content-stack';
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
  children,
  expanded,
  onToggle,
  title,
  subtitle,
  testID,
  toggleTestID,
}: PropsWithChildren<{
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
              <Typography.Caption numberOfLines={1}>{subtitle}</Typography.Caption>
            </ContentStack>
            <DisclosureChevron expanded={expanded} />
          </View>
        )}
      </TactilePressable>

      <DisclosureContent>{expanded ? <View>{children}</View> : null}</DisclosureContent>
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
  timestamp?: string;
  selected: boolean;
};

/** Pass through link events and refs injected by the host router. */
function Item({ title, timestamp, selected, ...linkProps }: ItemProps) {
  return (
    <TactilePressable
      accessibilityRole="link"
      {...linkProps}
      accessibilityState={{ selected }}
      className="py-0.5"
    >
      {({ pressed }) => (
        <View
          className={cn(
            'flex-row items-center gap-3 px-3 py-2',
            pressSurface.list.itemRadiusClassName,
            (pressed || selected) && 'bg-secondary',
          )}
          collapsable={false}
        >
          <View className="w-7" />
          <Typography.Body fit="remaining" numberOfLines={1}>
            {title}
          </Typography.Body>
          {timestamp ? <Typography.Caption>{timestamp}</Typography.Caption> : null}
        </View>
      )}
    </TactilePressable>
  );
}

export const SessionHistory = Object.assign(List, { Page, Group, State, Item });
