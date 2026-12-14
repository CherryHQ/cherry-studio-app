import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import { Button, Section, Typography } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';

import { ManagedMark, useManagedLabel } from '@/frontend/components/Policy';

const statusTones = { danger: 'error', default: 'muted', success: 'success' } as const;

export type PluginRowStatus = { label: string; tone: keyof typeof statusTones };

export type PluginRowAddAction = { accessibilityLabel: string; onPress: () => void };

/**
 * A navigable entry shared by every group on the plugins page. Text is clamped to one line each so
 * rows keep one height. The trailing column holds either the entry's status or, for something not
 * yet added, a round add button that starts adding it directly. Inside an organization-owned
 * resource's policy scope the entry carries the managed badge beside its title.
 */
export function PluginRow({
  addAction,
  description,
  icon,
  onPress,
  status,
  testID,
  title,
}: {
  addAction?: PluginRowAddAction;
  description?: string;
  icon: ReactNode;
  onPress: () => void;
  status?: PluginRowStatus;
  testID?: string;
  title: string;
}) {
  const managedTitle = useManagedLabel(title);
  return (
    <Section.IdentityItem
      accessibilityLabel={[managedTitle, status?.label, description].filter(Boolean).join(', ')}
      description={description}
      label={title}
      labelAccessory={<ManagedMark />}
      prominence="strong"
      leading={icon}
      onPress={onPress}
      showChevron={false}
      testID={testID}
      trailing={
        status ? (
          <Typography.Compact fit="fixed" tone={statusTones[status.tone]} numberOfLines={1}>
            {status.label}
          </Typography.Compact>
        ) : addAction ? (
          <Button
            accessibilityLabel={addAction.accessibilityLabel}
            icon={<PlusIcon />}
            onPress={addAction.onPress}
            shape="pill"
            size="xs"
            testID={testID ? `${testID}-add` : undefined}
            variant="secondary"
          />
        ) : undefined
      }
    />
  );
}
