import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { CardMathText } from '@ui/components/markdown-text/components/math-text';
import { Typography } from '@ui/components/typography';
import { FirstLine } from '@ui/components/typography/first-line';
import { Inline } from '@ui/layout/content-stack';
import { prepareMathMarkdown } from '@ui/markdown/prepare-math-markdown';
import { View } from 'react-native';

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
  const hasMath =
    (title ? prepareMathMarkdown(title) !== null : false) || prepareMathMarkdown(text) !== null;
  const accessibilityRole = tone === 'warning' || tone === 'danger' ? 'alert' : undefined;

  return (
    <Inline align="start" gap="compact" testID={testID}>
      <FirstLine role="caption">
        <Icon accessible={false} className={`size-3.5 ${color}`} />
      </FirstLine>
      {hasMath ? (
        <View accessibilityRole={accessibilityRole} className="min-w-0 flex-1 gap-0.5">
          {title ? (
            <CardMathText
              fallback={
                <Typography.Caption emphasis="medium" selectable tone="default">
                  {title}
                </Typography.Caption>
              }
              role="captionMedium"
              selectable
              text={title}
            />
          ) : null}
          <CardMathText
            fallback={<Typography.Caption selectable>{text}</Typography.Caption>}
            role="caption"
            selectable
            text={text}
          />
        </View>
      ) : (
        <Typography.Caption accessibilityRole={accessibilityRole} fit="remaining" selectable>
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
      )}
    </Inline>
  );
}
