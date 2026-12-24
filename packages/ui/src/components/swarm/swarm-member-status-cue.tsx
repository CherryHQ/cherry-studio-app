import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ClockIcon from '@cherrystudio/app-icons/icons/clock';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';

import { Inline } from '../../layout/content-stack';
import { Badge } from '../chip/badge';
import { ActivityDot } from '../progress/activity-dot';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import type { SwarmMemberVisualStatus } from './swarm.types';

/** Compact status indicator shared by Swarm Stage and Audit views. */
export function SwarmMemberStatusCue({
  status,
  statusLabel,
}: {
  readonly status: SwarmMemberVisualStatus;
  readonly statusLabel: string;
}) {
  if (status === 'working') {
    return (
      <Inline gap="tight" size="fixed">
        <ActivityDot active tone="primary" />
        <Typography.Caption emphasis="medium" numberOfLines={1}>
          {statusLabel}
        </Typography.Caption>
      </Inline>
    );
  }
  if (status === 'blocked') {
    return <Badge icon={TriangleAlertIcon} label={statusLabel} tone="warning" />;
  }
  if (status === 'done') {
    return (
      <Inline gap="tight" size="fixed">
        <Glyph fixed icon={CheckIcon} size="caption" tone="success" />
        <Typography.Caption numberOfLines={1}>{statusLabel}</Typography.Caption>
      </Inline>
    );
  }
  if (status === 'waiting') {
    return (
      <Inline gap="tight" size="fixed">
        <Glyph fixed icon={ClockIcon} size="caption" tone="subtle" />
        <Typography.Caption numberOfLines={1} tone="subtle">
          {statusLabel}
        </Typography.Caption>
      </Inline>
    );
  }
  return <Badge label={statusLabel} tone="neutral" />;
}
