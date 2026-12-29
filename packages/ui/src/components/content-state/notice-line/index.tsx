import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';

import { Inline } from '../../../layout/content-stack';
import { Typography } from '../../typography';

const icons = {
  danger: { icon: TriangleAlertIcon, color: 'text-error' },
  info: { icon: InfoIcon, color: 'text-muted-foreground' },
  success: { icon: CircleCheckIcon, color: 'text-success' },
  warning: { icon: TriangleAlertIcon, color: 'text-warning' },
} as const;

export type NoticeLineProps = {
  tone: keyof typeof icons;
  title?: string;
  text: string;
  testID?: string;
};

export function NoticeLine({ tone, title, text, testID }: NoticeLineProps) {
  const { icon: Icon, color } = icons[tone];
  return (
    <Inline align="start" gap="snug" testID={testID}>
      <Icon accessible={false} className={`mt-0.5 size-3.5 shrink-0 ${color}`} />
      <Typography.Caption
        accessibilityRole={tone === 'warning' || tone === 'danger' ? 'alert' : undefined}
        fit="remaining"
        selectable
      >
        {title ? (
          <>
            <Typography.Span emphasis="strong" tone="default">
              {title}
            </Typography.Span>
            {'\n'}
            {text}
          </>
        ) : (
          text
        )}
      </Typography.Caption>
    </Inline>
  );
}
