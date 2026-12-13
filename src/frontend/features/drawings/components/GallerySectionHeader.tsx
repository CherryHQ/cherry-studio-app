import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { TactilePressable, Typography } from '@cherrystudio/ui/components';
import { View } from 'react-native';

/** A gallery section title, with an optional quiet "see all" action on the right. */
export function GallerySectionHeader({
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
          <ChevronRightIcon className="size-4 text-muted-foreground" />
        </TactilePressable>
      ) : null}
    </View>
  );
}
