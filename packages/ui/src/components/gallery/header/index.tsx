import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { View } from 'react-native';

/** A gallery section title, with an optional quiet "see all" action on the right. */
export function GalleryHeader({
  action,
  title,
}: {
  action?: { label: string; onPress: () => void; testID?: string };
  title: string;
}) {
  return (
    <View className="min-h-8 flex-row items-center justify-between px-4">
      <Typography.SubsectionTitle accessibilityRole="header">{title}</Typography.SubsectionTitle>
      {action ? (
        <TactilePressable
          accessibilityLabel={action.label}
          accessibilityRole="button"
          className="active:opacity-60"
          contentClassName="flex-row items-center gap-0.5"
          hitSlop={10}
          onPress={action.onPress}
          testID={action.testID}
        >
          <Typography.Description>{action.label}</Typography.Description>
          <Glyph icon={ChevronRightIcon} tone="muted" />
        </TactilePressable>
      ) : null}
    </View>
  );
}
