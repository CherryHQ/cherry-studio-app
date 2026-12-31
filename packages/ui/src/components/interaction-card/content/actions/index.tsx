import { TableActionContext } from '@ui/components/analytics/table/action-context';
import { Button } from '@ui/components/button';
import { CardMathText } from '@ui/components/markdown-text/components/math-text';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack } from '@ui/layout/content-stack';
import { use } from 'react';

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
      {detail ? (
        <CardMathText
          fallback={<Typography.Description>{detail}</Typography.Description>}
          role="description"
          text={detail}
        />
      ) : null}
      {error ? <Typography.Description>{error}</Typography.Description> : null}
      {button}
    </ContentStack>
  );
}
