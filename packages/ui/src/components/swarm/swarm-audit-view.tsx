import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ClockIcon from '@cherrystudio/app-icons/icons/clock';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Text, View } from 'react-native';

import { Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { Button } from '../button';
import { Badge } from '../chip/badge';
import { ActivityDot } from '../progress/activity-dot';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { SwarmSegmentedBar } from './swarm-segmented-bar';
import type { SwarmAuditViewProps, SwarmMemberVisualStatus } from './swarm.types';

function ChecklistStatusIcon({ status }: { readonly status: SwarmMemberVisualStatus }) {
  if (status === 'done') {
    return (
      <View className="size-5 shrink-0 items-center justify-center rounded-full bg-success-subtle">
        <Glyph fixed icon={CheckIcon} size="indicator" tone="success" />
      </View>
    );
  }
  if (status === 'working') {
    return (
      <View className="size-5 shrink-0 items-center justify-center rounded-full bg-secondary">
        <ActivityDot active tone="primary" />
      </View>
    );
  }
  if (status === 'blocked') {
    return (
      <View className="size-5 shrink-0 items-center justify-center rounded-full bg-warning-subtle">
        <Glyph fixed icon={TriangleAlertIcon} size="indicator" tone="warning" />
      </View>
    );
  }
  if (status === 'waiting') {
    return (
      <View className="size-5 shrink-0 items-center justify-center rounded-full bg-secondary">
        <Glyph fixed icon={ClockIcon} size="indicator" tone="subtle" />
      </View>
    );
  }
  return (
    <View className="size-5 shrink-0 items-center justify-center rounded-full bg-secondary">
      <ActivityDot active={false} tone="muted" />
    </View>
  );
}

/**
 * Swappable airy Task & Deliverables Board view (matching DSHGo right-hand Kanban).
 * Uses a single calm goal/checklist surface with segmented progress instead of heavy KPI boxes.
 */
export function SwarmAuditView({
  blockedWorkers = 0,
  decisions,
  decisionsEmptyLabel,
  decisionsLabel,
  deliverables,
  deliverablesEmptyLabel,
  deliverablesLabel,
  doneWorkers,
  goal,
  goalLabel,
  memberSummaries,
  membersLabel,
  status,
  statusLabel,
  summary,
  summaryLabel,
  testID,
  totalWorkers,
}: SwarmAuditViewProps) {
  const memberItems = memberSummaries.map((member, pos) => ({ member, divided: pos > 0 }));
  const decisionItems = decisions.map((decision, pos) => ({ decision, divided: pos > 0 }));
  const deliverableItems = deliverables.map((item, pos) => ({ item, divided: pos > 0 }));

  return (
    <View className="gap-4" testID={testID}>
      <View className="gap-3.5 rounded-2xl border-continuous bg-card p-4">
        <Inline gap="control" justify="between">
          <Inline gap="tight" size="remaining">
            <Typography.Caption emphasis="medium" tone="subtle">
              {goalLabel}
            </Typography.Caption>
            <Badge
              label={statusLabel}
              tone={
                status === 'blocked' ? 'warning' : status === 'completed' ? 'positive' : 'neutral'
              }
            />
          </Inline>
          {totalWorkers > 0 ? (
            <Text
              className="font-mono text-xs tabular-nums text-muted-foreground"
              numberOfLines={1}
            >
              {doneWorkers}/{totalWorkers}
            </Text>
          ) : null}
        </Inline>

        <Typography.Body selectable>{goal}</Typography.Body>

        <SwarmSegmentedBar blocked={blockedWorkers} done={doneWorkers} total={totalWorkers} />

        {summary && summaryLabel ? (
          <View className="gap-1 border-t border-border-subtle pt-3">
            <Typography.Caption emphasis="medium" tone="subtle">
              {summaryLabel}
            </Typography.Caption>
            <Typography.Compact selectable>{summary}</Typography.Compact>
          </View>
        ) : null}

        <View className="gap-1 border-t border-border-subtle pt-3" testID="swarm-audit-members">
          <Typography.Caption emphasis="medium" tone="subtle">
            {membersLabel}
          </Typography.Caption>
          <View>
            {memberItems.map(({ divided, member }) => (
              <View
                className={cn(
                  'flex-row items-center justify-between gap-3 py-2.5',
                  divided && 'border-t border-border-subtle',
                )}
                key={member.name}
              >
                <Inline gap="compact" size="remaining">
                  <ChecklistStatusIcon status={member.status} />
                  <View className="min-w-0 flex-1">
                    <Inline gap="tight">
                      <Typography.Compact emphasis="medium" format="code" numberOfLines={1}>
                        @{member.name}
                      </Typography.Compact>
                      <Typography.Caption numberOfLines={1} tone="subtle">
                        {member.roleLabel}
                      </Typography.Caption>
                    </Inline>
                    <Typography.Caption numberOfLines={1} tone="subtle">
                      {member.statsText}
                    </Typography.Caption>
                  </View>
                </Inline>
                <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
                  {member.renderAvatar(20)}
                </View>
              </View>
            ))}
          </View>
        </View>
      </View>

      <View
        className="gap-2 rounded-2xl border-continuous bg-card px-4 py-3.5"
        testID="swarm-audit-decisions"
      >
        <Typography.Caption emphasis="medium" tone="subtle">
          {decisionsLabel}
        </Typography.Caption>
        {decisionItems.length === 0 ? (
          <Typography.Caption tone="subtle">{decisionsEmptyLabel}</Typography.Caption>
        ) : (
          <View>
            {decisionItems.map(({ decision, divided }) => (
              <View
                className={cn(
                  'flex-row items-center justify-between gap-3 py-2.5',
                  divided && 'border-t border-border-subtle',
                )}
                key={decision.id}
              >
                <View className="min-w-0 flex-1 gap-0.5">
                  <Inline gap="tight">
                    <Typography.Caption emphasis="medium" format="code">
                      {decision.memberLabel}
                    </Typography.Caption>
                    <Badge label={decision.kindLabel} tone="neutral" />
                    <Badge label={decision.statusLabel} tone={decision.statusTone} />
                  </Inline>
                  <Typography.Compact numberOfLines={2}>{decision.title}</Typography.Compact>
                </View>
                {decision.actionLabel && decision.onPress ? (
                  <Button haptic="light" onPress={decision.onPress} shape="pill" size="sm">
                    <Button.Label numberOfLines={1}>{decision.actionLabel}</Button.Label>
                  </Button>
                ) : null}
              </View>
            ))}
          </View>
        )}
      </View>

      <View
        className="gap-2 rounded-2xl border-continuous bg-card px-4 py-3.5"
        testID="swarm-audit-deliverables"
      >
        <Typography.Caption emphasis="medium" tone="subtle">
          {deliverablesLabel}
        </Typography.Caption>
        {deliverableItems.length === 0 ? (
          <Typography.Caption tone="subtle">{deliverablesEmptyLabel}</Typography.Caption>
        ) : (
          <View>
            {deliverableItems.map(({ divided, item }) => (
              <View
                className={cn(
                  'flex-row items-start gap-2.5 py-2.5',
                  divided && 'border-t border-border-subtle',
                )}
                key={item.id}
              >
                <Glyph fixed icon={FileTextIcon} size="control" tone="muted" />
                <View className="min-w-0 flex-1 gap-0.5">
                  <Inline gap="tight" justify="between">
                    <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={1}>
                      {item.title}
                    </Typography.Compact>
                    <Typography.Caption format="code" tone="subtle">
                      {item.seqLabel}
                    </Typography.Caption>
                  </Inline>
                  <Typography.Caption format="code" numberOfLines={1} tone="subtle">
                    {item.authorLabel}
                  </Typography.Caption>
                  <Typography.Caption numberOfLines={2} tone="subtle">
                    {item.detail}
                  </Typography.Caption>
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}
