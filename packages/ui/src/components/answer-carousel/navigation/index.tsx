import { BackgroundPressExclusion } from '@ui/components/background-press';
import { PageControls, type PageControlsProps } from '@ui/components/page-controls';
import { Typography } from '@ui/components/typography';
import { Inline } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';

/** Compact alternative for readers showing a single answer inline. */
export function AnswerNavigation({
  avatar,
  title,
  ...controls
}: PageControlsProps & { avatar?: ReactNode; title?: string }) {
  return (
    <BackgroundPressExclusion>
      <Inline gap="compact" size="fullWidth">
        {avatar}
        <Typography.Compact emphasis="strong" fit="remaining" numberOfLines={1}>
          {title}
        </Typography.Compact>
        <PageControls {...controls} />
      </Inline>
    </BackgroundPressExclusion>
  );
}
