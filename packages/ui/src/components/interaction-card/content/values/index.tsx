import { Columns, Value } from '@ui/components/analytics/details';
import { Badge, type BadgeProps } from '@ui/components/chip/badge';
import { ContentList, type ContentListItemProps } from '@ui/components/content-list';
import { NoticeLine } from '@ui/components/content-state/notice-line';
import { CardMathText } from '@ui/components/markdown-text/components/math-text';
import { ProgressBar } from '@ui/components/progress/progress-bar';
import { Section } from '@ui/components/section';
import { ValueRow } from '@ui/components/section/value-row';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack, Inline } from '@ui/layout/content-stack';

import { icons, type IconName } from '../icons';

type Tone = 'success' | 'neutral' | 'info' | 'warning' | 'error';

// Card renderers supply content only. Keep native text props private to CherryUI.
type Copy = { children: string | number };

export function Text({ children }: Copy) {
  if (typeof children !== 'string') return <Typography.Body>{children}</Typography.Body>;
  return (
    <CardMathText
      fallback={<Typography.Body>{children}</Typography.Body>}
      role="body"
      text={children}
    />
  );
}

export function Caption({ children }: Copy) {
  if (typeof children !== 'string') return <Typography.Caption>{children}</Typography.Caption>;
  return (
    <CardMathText
      fallback={<Typography.Caption>{children}</Typography.Caption>}
      role="caption"
      text={children}
    />
  );
}

export function Description({ children }: Copy) {
  if (typeof children !== 'string') {
    return <Typography.Description>{children}</Typography.Description>;
  }
  return (
    <CardMathText
      fallback={<Typography.Description>{children}</Typography.Description>}
      role="description"
      text={children}
    />
  );
}

export function Icon({ name, tone = 'neutral' }: { name: IconName; tone?: Tone }) {
  return (
    <Glyph
      icon={icons[name]}
      tone={tone === 'neutral' ? 'muted' : tone === 'info' ? 'tagBlue' : tone}
      accessible={false}
      fixed
    />
  );
}

export function Divider() {
  return <Section.Separator inset="none" />;
}

export function Alert({
  title,
  text,
  tone = 'info',
}: {
  title?: string;
  text: string;
  tone?: Exclude<Tone, 'neutral'>;
}) {
  return <NoticeLine title={title} text={text} tone={tone === 'error' ? 'danger' : tone} />;
}

export function Status({ label, tone }: { label: string; tone?: BadgeProps['tone'] }) {
  return (
    <Inline size="contained">
      <Badge.Inline label={label} tone={tone} />
    </Inline>
  );
}

export function ListItem({
  icon,
  ...props
}: Omit<ContentListItemProps, 'leading'> & { icon?: IconName }) {
  return <ContentList.Item {...props} leading={icon && <Icon name={icon} />} />;
}

export function Heading({ children }: { children: string }) {
  return (
    <CardMathText
      accessibilityRole="header"
      fallback={
        <Typography.Body accessibilityRole="header" emphasis="strong">
          {children}
        </Typography.Body>
      }
      role="bodyStrong"
      text={children}
    />
  );
}

export function Detail({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  if (!detail) return <ValueRow label={label} value={value} variant="detail" />;
  return (
    <Inline justify="between" wrap gap="compact">
      <ContentStack gap="detail" size="contained">
        <Typography.Body emphasis="medium">{label}</Typography.Body>
        <Typography.Description>{detail}</Typography.Description>
      </ContentStack>
      <Typography.Heading format="numeric" fit="compress">
        {value}
      </Typography.Heading>
    </Inline>
  );
}

export function Metrics({
  items,
}: {
  items: readonly { key: string; label: string; value: string }[];
}) {
  return (
    <Columns>
      {items.map(({ key, label, value }) => (
        <Value key={key} label={label} value={value} />
      ))}
    </Columns>
  );
}

export function Progress({
  label,
  percent,
  value,
}: {
  label: string;
  percent: number;
  value: string;
}) {
  if (percent < 0 || percent > 100)
    return <ValueRow label={label} value={value} variant="detail" />;
  return (
    <ContentStack gap="tight">
      <Typography.Compact>{label}</Typography.Compact>
      <ProgressBar label={label} percent={Math.round(percent)} />
    </ContentStack>
  );
}
