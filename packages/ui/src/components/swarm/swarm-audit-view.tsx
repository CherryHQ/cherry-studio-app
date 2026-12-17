import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import { Text, View } from 'react-native';

import { Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { Button } from '../button';
import { Badge } from '../chip/badge';
import { ProgressTrack } from '../progress/progress-track';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { SwarmMemberStatusCue } from './swarm-member-status-cue';
import type { SwarmAuditViewProps } from './swarm.types';

/**
 * Swappable Audit & Deliverables Ledger view.
 * Presents the Swarm goal, member contributions, full decision trail, and deliverables.
 */
export function SwarmAuditView({
  decisions,
  decisionsEmptyLabel,
  decisionsLabel,
  deliverables,
  deliverablesEmptyLabel,
  deliverablesLabel,
  goal,
  goalLabel,
  memberSummaries,
  membersLabel,
  progressRatio,
  stats,
  status,
  statusLabel,
  summary,
  summaryLabel,
  testID,
}: SwarmAuditViewProps) {
  const statItems = stats.map((stat, pos) => ({ stat, divided: pos > 0 }));
  const memberItems = memberSummaries.map((member, pos) => ({ member, divided: pos > 0 }));
  const decisionItems = decisions.map((decision, pos) => ({ decision, divided: pos > 0 }));
  const deliverableItems = deliverables.map((item, pos) => ({ item, divided: pos > 0 }));

  return (
    <View className="gap-5" testID={testID}>
      <View className="gap-3 rounded-2xl border-continuous bg-card p-4">
        <Inline gap="control" justify="between">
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
        <Typography.Body selectable>{goal}</Typography.Body>
        <ProgressTrack percent={Math.round(progressRatio * 100)} variant="usage" />
        <View className="flex-row border-t border-border-subtle pt-3">
          {statItems.map(({ divided, stat }) => (
            <View
              className={cn(
                'min-w-0 flex-1 gap-0.5',
                divided && 'border-l border-border-subtle pl-3',
              )}
              key={stat.key}
            >
              <Text className="text-base font-semibold tabular-nums text-foreground">
                {stat.value}
              </Text>
              <Typography.Caption numberOfLines={1} tone="subtle">
                {stat.label}
              </Typography.Caption>
            </View>
          ))}
        </View>
      </View>

      {summary && summaryLabel ? (
        <View className="gap-1.5 border-t border-border-subtle pt-3">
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
                <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
                  {member.renderAvatar(26)}
                </View>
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
              <SwarmMemberStatusCue status={member.status} statusLabel={member.statusLabel} />
            </View>
          ))}
        </View>
      </View>

      <View className="gap-1 border-t border-border-subtle pt-3" testID="swarm-audit-decisions">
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

      <View className="gap-1 border-t border-border-subtle pt-3" testID="swarm-audit-deliverables">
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
