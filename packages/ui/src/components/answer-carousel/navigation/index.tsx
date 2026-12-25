import type { ReactNode } from 'react';

import { Inline } from '../../../layout/content-stack';
import { BackgroundPressExclusion } from '../../background-press';
import { PageControls, type PageControlsProps } from '../../page-controls';
import { Typography } from '../../typography';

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
