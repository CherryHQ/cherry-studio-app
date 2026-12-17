import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { View } from 'react-native';

import { Inline } from '../../layout/content-stack';
import { SHEET_GEOMETRY } from '../../layout/sheet-geometry';
import { BackgroundPressExclusion } from '../background-press';
import { Button } from '../button';
import { Badge } from '../chip/badge';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import type { SwarmDecisionBannerProps } from './swarm.types';

export function SwarmDecisionBanner({
  memberLabel,
  onOpenSwarm,
  openLabel,
  queueLabel,
  renderAvatar,
  testID,
  title,
}: SwarmDecisionBannerProps) {
  return (
    <BackgroundPressExclusion>
      <View className="w-full self-center px-3" style={{ maxWidth: SHEET_GEOMETRY.maxWidth }}>
        <View
          className="flex-row items-center justify-between gap-3 rounded-2xl border-continuous border border-border-strong bg-card px-3.5 py-2.5"
          testID={testID}
        >
          <Inline gap="compact" size="remaining">
            <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
              {renderAvatar(28)}
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Inline gap="tight">
                <View className="size-1.5 shrink-0 rounded-full bg-warning" />
                <Typography.Caption
                  emphasis="medium"
                  format="code"
                  numberOfLines={1}
                  tone="warning"
                >
                  {memberLabel}
                </Typography.Caption>
                {queueLabel ? <Badge label={queueLabel} tone="warning" /> : null}
              </Inline>
              <Typography.Compact emphasis="medium" numberOfLines={1}>
                {title}
              </Typography.Compact>
            </View>
          </Inline>

          <Button
            haptic="light"
            onPress={onOpenSwarm}
            shape="pill"
            size="sm"
            testID={testID ? `${testID}-open` : undefined}
            variant="secondary"
          >
            <Button.Label numberOfLines={1}>{openLabel}</Button.Label>
            <Glyph fixed icon={ChevronRightIcon} size="caption" />
          </Button>
        </View>
      </View>
    </BackgroundPressExclusion>
  );
}
