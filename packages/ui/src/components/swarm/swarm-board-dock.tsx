import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Pressable, Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { Inline } from '../../layout/content-stack';
import { Button } from '../button';
import { ActivityDot } from '../progress/activity-dot';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { SwarmSegmentedBar } from './swarm-segmented-bar';
import type { SwarmBoardDockProps, SwarmVisualStatus } from './swarm.types';

function DockStatusMark({ status }: { readonly status: SwarmVisualStatus }) {
  if (status === 'active') return <ActivityDot active tone="primary" />;
  if (status === 'blocked') return <ActivityDot active={false} tone="warning" />;
  if (status === 'completed') return <Glyph fixed icon={CheckIcon} size="caption" tone="success" />;
  if (status === 'failed') {
    return <Glyph fixed icon={TriangleAlertIcon} size="caption" tone="destructive" />;
  }
  return <ActivityDot active={false} tone="muted" />;
}

/**
 * Single-row floating Progress Dock rendered right above the Board composer.
 * Displays live status, `done/total`, mini segmented tick bars, optional Stop pill,
 * and a one-tap chevron that switches directly to the Audit Task Board.
 */
export function SwarmBoardDock({
  accessibilityLabel,
  blockedWorkers = 0,
  doneWorkers,
  onOpenAudit,
  status,
  statusLabel,
  stopAction,
  testID,
  totalWorkers,
}: SwarmBoardDockProps) {
  return (
    <View
      className="flex-row items-center gap-2 rounded-2xl border-continuous border border-border-subtle bg-card px-3 py-2"
      testID={testID}
    >
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        className="min-h-10 min-w-0 flex-1 flex-row items-center gap-2.5"
        hitSlop={4}
        onPress={() => {
          haptics.selection();
          onOpenAudit();
        }}
        testID="swarm-board-dock-open-audit"
      >
        <Inline gap="tight" size="fixed">
          <DockStatusMark status={status} />
          <Typography.Caption emphasis="medium" numberOfLines={1}>
            {statusLabel}
          </Typography.Caption>
        </Inline>

        {totalWorkers > 0 ? (
          <Text className="font-mono text-xs tabular-nums text-muted-foreground" numberOfLines={1}>
            {doneWorkers}/{totalWorkers}
          </Text>
        ) : null}

        <View className="min-w-10 flex-1">
          <SwarmSegmentedBar
            blocked={blockedWorkers}
            compact
            done={doneWorkers}
            total={totalWorkers}
          />
        </View>

        <Glyph fixed icon={ChevronUpIcon} size="caption" tone="subtle" />
      </Pressable>

      {stopAction ? (
        <Button
          disabled={stopAction.disabled}
          haptic="light"
          loading={stopAction.loading}
          onPress={stopAction.onPress}
          shape="pill"
          size="sm"
          testID={stopAction.testID}
          variant="destructive"
        >
          <Button.Label numberOfLines={1}>{stopAction.label}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}
