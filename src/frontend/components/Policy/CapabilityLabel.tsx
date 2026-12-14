import { LockedMark, Typography } from '@cherrystudio/ui/components';
import { View } from 'react-native';

import { type EditionCapabilities, editionCapabilities } from '@/shared/data/managedPolicy';

/**
 * An entry's label, followed by the organization's mark when the organization owns what the entry
 * opens, such as the providers of an enterprise profile.
 */
export function CapabilityLabel({
  capability,
  label,
}: {
  capability: keyof EditionCapabilities;
  label: string;
}) {
  return (
    <View className="min-w-0 flex-row items-center gap-1.5">
      <Typography.Body fit="shrink" numberOfLines={1}>
        {label}
      </Typography.Body>
      {editionCapabilities()[capability] ? null : <LockedMark />}
    </View>
  );
}
