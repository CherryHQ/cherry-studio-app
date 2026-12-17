import CheckIcon from '@cherrystudio/app-icons/icons/check';
import { Pressable, View } from 'react-native';

import { haptics } from '../../haptics';
import { Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { Badge } from '../chip/badge';
import { Input } from '../input';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import type { SwarmLaunchCardProps } from './swarm.types';

export function SwarmLaunchCard({
  goal,
  goalLabel,
  goalPlaceholder,
  onChangeGoal,
  rosterLabel,
  subtitle,
  templates,
  templatesLabel,
  testID,
  workers,
}: SwarmLaunchCardProps) {
  return (
    <View className="gap-5" testID={testID}>
      <Typography.Caption tone="subtle">{subtitle}</Typography.Caption>

      <View className="gap-2">
        <Typography.Caption emphasis="medium" tone="subtle">
          {templatesLabel}
        </Typography.Caption>
        <View className="gap-2">
          {templates.map((template) => (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ selected: template.selected }}
              className={cn(
                'gap-1 rounded-2xl border-continuous border px-3.5 py-3 active:opacity-80',
                template.selected ? 'border-border-selected bg-secondary' : 'border-border bg-card',
              )}
              key={template.id}
              onPress={() => {
                haptics.selection();
                template.onSelect();
              }}
              testID={template.testID}
            >
              <Inline gap="control" justify="between">
                <Inline gap="tight" size="remaining">
                  <Typography.Compact emphasis="strong" fit="remaining" numberOfLines={1}>
                    {template.title}
                  </Typography.Compact>
                  <Badge label={template.badge} tone="neutral" />
                </Inline>
                {template.selected ? (
                  <Glyph fixed icon={CheckIcon} size="caption" tone="default" />
                ) : null}
              </Inline>
              <Typography.Caption numberOfLines={2} tone="subtle">
                {template.description}
              </Typography.Caption>
            </Pressable>
          ))}
        </View>
      </View>

      <View className="gap-2">
        <Typography.Caption emphasis="medium" tone="subtle">
          {goalLabel}
        </Typography.Caption>
        <Input
          accessibilityLabel={goalLabel}
          multiline
          multilineMode="autoGrow"
          onChangeText={onChangeGoal}
          placeholder={goalPlaceholder}
          testID={testID ? `${testID}-goal-input` : undefined}
          value={goal}
        />
      </View>

      <View className="gap-1">
        <Typography.Caption emphasis="medium" tone="subtle">
          {rosterLabel}
        </Typography.Caption>
        <View>
          {workers.map((worker, index) => (
            <View
              className={cn(
                'flex-row items-center justify-between gap-2.5 py-2',
                index > 0 && 'border-t border-border-subtle',
              )}
              key={worker.name}
            >
              <Inline gap="compact" size="remaining">
                <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
                  {worker.renderAvatar(26)}
                </View>
                <View className="min-w-0 flex-1">
                  <Inline gap="tight">
                    <Typography.Compact emphasis="medium" format="code" numberOfLines={1}>
                      @{worker.name}
                    </Typography.Compact>
                    <Typography.Caption numberOfLines={1} tone="subtle">
                      {worker.roleLabel}
                    </Typography.Caption>
                  </Inline>
                  {worker.sliceTarget ? (
                    <Typography.Caption numberOfLines={1} tone="subtle">
                      {worker.sliceTarget}
                    </Typography.Caption>
                  ) : null}
                </View>
              </Inline>
              <Badge label={worker.contextLabel} tone="neutral" />
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}
