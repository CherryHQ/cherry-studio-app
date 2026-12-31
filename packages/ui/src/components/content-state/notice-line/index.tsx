import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Typography } from '@ui/components/typography';
import { FirstLine } from '@ui/components/typography/first-line';
import { Inline } from '@ui/layout/content-stack';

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
    <Inline align="start" gap="compact" testID={testID}>
      <FirstLine role="caption">
        <Icon accessible={false} className={`size-3.5 ${color}`} />
      </FirstLine>
      <Typography.Caption
        accessibilityRole={tone === 'warning' || tone === 'danger' ? 'alert' : undefined}
        fit="remaining"
        selectable
      >
        {title ? (
          <>
            <Typography.Span emphasis="medium" tone="default">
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
