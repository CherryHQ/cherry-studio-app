import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { LockedGroupSlice } from '@ui/components/locked/locked-group';
import { Sortable } from '@ui/components/sortable';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { PageContainer } from '@ui/layout/page-container';
import { fadeFastEnter } from '@ui/motion/presets';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

type Children = { children: ReactNode };

export function Pane({ children }: Children) {
  return (
    <Animated.View className="flex-1" entering={fadeFastEnter}>
      {children}
    </Animated.View>
  );
}
export function Actions({ children }: Children) {
  return <View className="flex-row items-center justify-between px-4 py-2">{children}</View>;
}
export function Filters({ children, preview }: Children & { preview?: boolean }) {
  return preview ? (
    <PageContainer className="pt-1 pb-2">{children}</PageContainer>
  ) : (
    <View className="px-4 pb-3">{children}</View>
  );
}
export function Empty({ children }: { children: string }) {
  return (
    <PageContainer className="items-center justify-center py-10">
      <Typography.Body align="center">{children}</Typography.Body>
    </PageContainer>
  );
}
export function Locked({ children, first, last }: Children & { first: boolean; last: boolean }) {
  return (
    <View className="mx-4">
      <LockedGroupSlice isFirst={first} isLast={last}>
        {children}
      </LockedGroupSlice>
    </View>
  );
}
export function GroupLabel({
  first,
  label,
  count,
  action,
}: {
  first: boolean;
  label: string;
  count: number;
  action?: ReactNode;
}) {
  const heading = (
    <>
      <Typography.Compact emphasis="medium" tone="subtle">
        {label}
      </Typography.Compact>
      <Typography.Compact format="numeric" tone="subtle">
        {count}
      </Typography.Compact>
    </>
  );
  return action ? (
    <PageContainer
      className={
        first ? 'flex-row items-center gap-2 pb-2' : 'mt-3 flex-row items-center gap-2 pb-2'
      }
    >
      {heading}
      <ContentStack size="fill" />
      <ContentStack size="fixed">{action}</ContentStack>
    </PageContainer>
  ) : (
    <Sortable.Chrome>
      <View
        className={
          first
            ? 'flex-row items-center justify-between px-4 pt-3 pb-2'
            : 'flex-row items-center justify-between px-4 pt-5 pb-2'
        }
      >
        {heading}
      </View>
    </Sortable.Chrome>
  );
}

export function Warning({
  action,
  description,
  message,
  testID,
}: {
  action?: ReactNode;
  description?: string;
  message: string;
  testID?: string;
}) {
  return (
    <View
      accessibilityRole="alert"
      className="mx-4 mb-2 rounded-2xl border border-warning-border bg-warning-subtle px-3.5 py-2.5"
      testID={testID}
    >
      <Inline gap="compact">
        <Inline align={description ? 'start' : 'center'} gap="compact" size="remaining">
          <Glyph
            accessible={false}
            className={description ? 'mt-0.5' : undefined}
            fixed
            icon={TriangleAlertIcon}
            tone="warningContrast"
          />
          <ContentStack gap="detail" size="remaining">
            <Typography.Compact emphasis="medium" numberOfLines={2} tone="warningContrast">
              {message}
            </Typography.Compact>
            {description ? (
              <Typography.Caption tone="warningContrast">{description}</Typography.Caption>
            ) : null}
          </ContentStack>
        </Inline>
        {action ? <ContentStack size="fixed">{action}</ContentStack> : null}
      </Inline>
    </View>
  );
}
