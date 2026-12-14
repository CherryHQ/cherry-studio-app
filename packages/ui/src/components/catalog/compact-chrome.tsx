import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { type ReactNode, useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ContentStack, Inline } from '../../layout/content-stack';
import { PageContainer } from '../../layout/page-container';
import { fadeFastEnter } from '../../motion/presets';
import { Button } from '../button';
import { DisclosureContent } from '../disclosure/disclosure-content';
import { LockedGroupSlice } from '../locked/locked-group';
import { Sortable } from '../sortable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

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
  children,
  disabled,
  expandLabel,
  collapseLabel,
  message,
  testID,
  toggleTestID,
}: Children & {
  action: ReactNode;
  disabled?: boolean;
  expandLabel: string;
  collapseLabel: string;
  message: string;
  testID?: string;
  toggleTestID?: string;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  return (
    <View
      className="mx-4 mb-2 rounded-2xl border border-warning-border bg-warning-subtle px-3.5 py-2.5"
      testID={testID}
    >
      <Inline gap="compact">
        <Glyph icon={TriangleAlertIcon} tone="warningContrast" fixed />
        <Typography.Compact
          emphasis="medium"
          fit="remaining"
          tone="warningContrast"
          numberOfLines={1}
        >
          {message}
        </Typography.Compact>
        <Button
          disabled={disabled}
          onPress={() => setIsExpanded((current) => !current)}
          size="xs"
          testID={toggleTestID}
          variant="ghost"
        >
          {isExpanded ? collapseLabel : expandLabel}
        </Button>
      </Inline>

      <DisclosureContent animateOnMount={false}>
        {isExpanded ? (
          <View className="mt-2 gap-2">
            <View className="-mx-3.5">{children}</View>
            {action}
          </View>
        ) : null}
      </DisclosureContent>
    </View>
  );
}
