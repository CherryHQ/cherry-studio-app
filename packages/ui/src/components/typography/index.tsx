import type { ComponentPropsWithRef } from 'react';
import { Text } from 'react-native';

import { cn } from '../../utils/cn';
import { tones } from './tones';

const emphasisClasses = {
  medium: 'font-medium',
  bold: 'font-bold',
  strong: 'font-semibold',
};

const fits = {
  remaining: 'min-w-0 flex-1',
  compress: 'min-w-0 shrink',
  fill: 'flex-1',
  shrink: 'shrink',
  fixed: 'shrink-0',
};

const alignments = { center: 'text-center', right: 'text-right' };
const formats = { code: 'font-mono', numeric: 'tabular-nums' };

export type TypographyProps = ComponentPropsWithRef<typeof Text> & {
  align?: keyof typeof alignments;
  className?: string;
  emphasis?: keyof typeof emphasisClasses;
  fit?: keyof typeof fits;
  underline?: boolean;
  format?: keyof typeof formats;
  tone?: keyof typeof tones;
};

function renderText(
  role: string,
  { align, className, emphasis, fit, format, tone, underline, ...props }: TypographyProps,
) {
  return (
    <Text
      {...props}
      className={cn(
        role,
        tone && tones[tone],
        emphasis && emphasisClasses[emphasis],
        format && formats[format],
        align && alignments[align],
        fit && fits[fit],
        underline && 'underline',
        className,
      )}
    />
  );
}

/** Nested copy inherits the parent's size, weight and color unless explicitly overridden. */
function Span(props: TypographyProps) {
  return renderText('', props);
}

function Body(props: TypographyProps) {
  return renderText('text-base text-foreground', props);
}

function Compact(props: TypographyProps) {
  return renderText('text-sm text-foreground', props);
}

function Description(props: TypographyProps) {
  return renderText('text-sm text-muted-foreground', props);
}

function Caption(props: TypographyProps) {
  return renderText('text-xs text-muted-foreground', props);
}

function Heading(props: TypographyProps) {
  return renderText('text-lg font-semibold text-foreground', props);
}

function SubsectionTitle(props: TypographyProps) {
  return renderText('text-xl font-semibold text-foreground', props);
}

function SectionTitle(props: TypographyProps) {
  return renderText('text-2xl font-semibold text-foreground', props);
}

function Title(props: TypographyProps) {
  return renderText('text-3xl font-semibold text-foreground', props);
}

export const Typography = {
  Span,
  Body,
  Compact,
  Description,
  Caption,
  Heading,
  SubsectionTitle,
  SectionTitle,
  Title,
};
