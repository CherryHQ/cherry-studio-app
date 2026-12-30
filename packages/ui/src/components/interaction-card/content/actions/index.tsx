import { use } from 'react';

import { ContentStack } from '../../../../layout/content-stack';
import { TableActionContext } from '../../../analytics/table/action-context';
import { Button } from '../../../button';
import { Typography } from '../../../typography';
import { Glyph } from '../../../typography/glyph';
import { icons, type IconName } from '../icons';

export function Action({
  label,
  detail,
  error,
  icon,
  variant = 'secondary',
  disabled,
  loading,
  onPress,
}: {
  label: string;
  detail?: string;
  error?: string;
  icon?: IconName;
  variant?: 'primary' | 'secondary' | 'ghost' | 'link';
  disabled?: boolean;
  loading?: boolean;
  onPress: () => void;
}) {
  const inTable = use(TableActionContext);
  const inline = inTable && (variant === 'link' || variant === 'ghost');
  const button = (
    <Button
      variant={variant === 'primary' ? 'default' : variant}
      size={inline ? 'inline' : inTable ? 'xs' : undefined}
      touchTarget={inline ? 'compact' : undefined}
      icon={icon ? <Glyph icon={icons[icon]} size="inherit" accessible={false} /> : undefined}
      disabled={disabled}
      loading={loading}
      onPress={onPress}
    >
      {label}
    </Button>
  );
  if (!detail && !error) return button;
  return (
    <ContentStack gap="tight">
      {detail ? <Typography.Description>{detail}</Typography.Description> : null}
      {error ? <Typography.Description>{error}</Typography.Description> : null}
      {button}
    </ContentStack>
  );
}
