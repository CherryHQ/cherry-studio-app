import Maximize2Icon from '@cherrystudio/app-icons/icons/maximize-2';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { ActivityDot, type ActivityDotTone } from '@ui/components/progress/activity-dot';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';
import { View } from 'react-native';

type SessionToolbarProps = { title: string } & (
  | { selection: { closeLabel: string; onExit: () => void; testID?: string } }
  | {
      renderAvatar: (size: number) => ReactNode;
      subtitle?: string;
      status?: string;
      tone?: ActivityDotTone;
      active?: boolean;
      expand?: { label: string; onPress: () => void; testID?: string };
    }
);

export function SessionToolbar(props: SessionToolbarProps) {
  const { title } = props;
  if ('selection' in props) {
    const { selection } = props;
    return (
      <View className="min-h-14 flex-row items-center gap-2.5 px-5 py-1.5">
        <TactilePressable
          accessibilityLabel={selection.closeLabel}
          accessibilityRole="button"
          className="-ml-2.5 size-11 shrink-0 items-center justify-center rounded-full active:bg-secondary"
          onPress={selection.onExit}
          testID={selection.testID}
        >
          <Glyph icon={XIcon} size="action" />
        </TactilePressable>
        <Typography.Body
          accessibilityRole="header"
          emphasis="strong"
          fit="remaining"
          numberOfLines={1}
        >
          {title}
        </Typography.Body>
      </View>
    );
  }

  const { renderAvatar, subtitle, tone, active, status, expand } = props;
  return (
    <View className="min-h-14 flex-row items-center gap-2.5 px-5 py-1.5">
      <Inline gap="control" size="remaining">
        {renderAvatar(28)}
        <ContentStack size="remaining">
          <Typography.Body accessibilityRole="header" emphasis="strong" numberOfLines={1}>
            {title}
          </Typography.Body>
          {status ? (
            <Inline gap="snug" size="bounded">
              <ActivityDot tone={tone} active={active} />
              {subtitle ? (
                <>
                  <Typography.Caption fit="compress" numberOfLines={1}>
                    {subtitle}
                  </Typography.Caption>
                  <Typography.Caption accessible={false} fit="fixed">
                    ·
                  </Typography.Caption>
                </>
              ) : null}
              <Typography.Caption fit="fixed" numberOfLines={1}>
                {status}
              </Typography.Caption>
            </Inline>
          ) : subtitle ? (
            <Typography.Caption fit="compress" numberOfLines={1}>
              {subtitle}
            </Typography.Caption>
          ) : null}
        </ContentStack>
      </Inline>
      {expand ? (
        <TactilePressable
          accessibilityLabel={expand.label}
          accessibilityRole="button"
          className="-mr-2.5 size-11 shrink-0 items-center justify-center rounded-full active:bg-secondary"
          onPress={expand.onPress}
          testID={expand.testID}
        >
          <Glyph icon={Maximize2Icon} size="control" />
        </TactilePressable>
      ) : null}
    </View>
  );
}
