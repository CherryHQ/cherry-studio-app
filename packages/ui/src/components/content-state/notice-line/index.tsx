import InfoIcon from '@cherrystudio/app-icons/icons/info';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';

import { Inline } from '../../../layout/content-stack';
import { Typography } from '../../typography';

const iconColor = {
  danger: 'text-error',
  info: 'text-muted-foreground',
  warning: 'text-warning',
} as const;

export type NoticeLineProps = {
  tone: keyof typeof iconColor;
  text: string;
  testID?: string;
};

export function NoticeLine({ tone, text, testID }: NoticeLineProps) {
  const Icon = tone === 'info' ? InfoIcon : TriangleAlertIcon;
  return (
    <Inline align="start" gap="snug" testID={testID}>
      <Icon className={`mt-0.5 size-3.5 shrink-0 ${iconColor[tone]}`} />
      <Typography.Caption
        accessibilityRole={tone === 'info' ? undefined : 'alert'}
        fit="remaining"
        selectable
      >
        {text}
      </Typography.Caption>
    </Inline>
  );
}
