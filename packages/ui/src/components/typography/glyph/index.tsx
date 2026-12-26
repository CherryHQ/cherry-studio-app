import type { LucideIconProps } from '@cherrystudio/app-icons';
import type { ComponentType } from 'react';

import { cn } from '../../../utils/cn';
import { tones } from '../tones';

export const MESSAGE_GLYPH_SIZE = 15;

const sizes = {
  indicator: 'size-3',
  caption: 'size-3.5',
  inline: 'size-4',
  navigation: 'size-4.5',
  control: 'size-5',
  action: 'size-6',
  preview: 'size-7',
  empty: 'size-8',
};

type IconProps = Pick<LucideIconProps, 'accessible' | 'className' | 'size'>;

export type GlyphProps = {
  icon: ComponentType<IconProps>;
  /** Message actions use a fixed optical size. Button slots supply their own size. */
  size?: keyof typeof sizes | 'message' | 'inherit';
  tone?: keyof typeof tones;
  fixed?: boolean;
  lightStroke?: boolean;
  accessible?: boolean;
  /** Passed by Button when it owns the size and variant of an icon slot. */
  className?: string;
};

/** Keep SVG selection with the caller. Resolve size and semantic contrast here, without a wrapper View. */
export function Glyph({
  icon: Icon,
  size = 'inline',
  fixed,
  lightStroke,
  tone,
  className,
  accessible,
}: GlyphProps) {
  const inSlot = size === 'inherit';
  const message = size === 'message';
  return (
    <Icon
      {...(lightStroke ? { strokeWidth: 1.6 } : {})}
      accessible={accessible}
      className={cn(
        className,
        !inSlot && !message && sizes[size],
        fixed && 'shrink-0',
        tone ? tones[tone] : !inSlot && tones.default,
      )}
      size={message ? MESSAGE_GLYPH_SIZE : undefined}
    />
  );
}
