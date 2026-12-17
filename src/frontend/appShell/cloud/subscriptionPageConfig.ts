import type {
  OfferBackground,
  OfferDualColor,
  OfferHighlightItem,
} from '@cherrystudio/ui/components';

import type {
  CloudSubscriptionLocalizedText,
  CloudSubscriptionPageConfig,
} from '@/shared/contracts/cloud';

export type ResolvedSubscriptionPageBlock =
  | Readonly<{
      id: string;
      type: 'media';
      imageUrl: string;
      aspectRatio?: number;
      caption?: string;
    }>
  | Readonly<{
      id: string;
      type: 'highlights';
      items: readonly OfferHighlightItem[];
    }>
  | Readonly<{
      id: string;
      type: 'note';
      text: string;
    }>;

export type ResolvedSubscriptionPageCta = Readonly<{
  labelTemplate?: string;
  variant: 'default' | 'secondary';
  shape: 'pill' | 'rounded';
  backgroundColor?: OfferDualColor;
  textColor?: OfferDualColor;
}>;

export type ResolvedSubscriptionPageView = Readonly<{
  background?: OfferBackground;
  heroImage?: Readonly<{
    imageUrl: string;
    aspectRatio?: number;
  }>;
  blocks: readonly ResolvedSubscriptionPageBlock[];
  hasCustomHighlights: boolean;
  cta?: ResolvedSubscriptionPageCta;
}>;

export function resolveLocalizedPageText(
  value: CloudSubscriptionLocalizedText | undefined,
  language: string,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  const tag = language.toLowerCase();
  const isZh = tag === 'zh-cn' || /^zh-hans(?:-|$)/.test(tag);
  const preferred = isZh ? value['zh-CN'] : value.en;
  const fallback = isZh ? value.en : value['zh-CN'];
  const picked = (preferred ?? fallback)?.trim();
  return picked && picked.length > 0 ? picked : undefined;
}

export function interpolateSubscriptionCta(
  template: string | undefined,
  vars: { price?: string; plan?: string },
): string | undefined {
  const raw = template?.trim();
  if (!raw) return undefined;
  const price = vars.price?.trim();
  if (raw.includes('{{price}}') && !price) {
    return undefined;
  }
  const resolved = raw
    .replaceAll('{{price}}', price ?? '')
    .replaceAll('{{plan}}', vars.plan?.trim() ?? '')
    .trim();
  return resolved.length > 0 ? resolved : undefined;
}

function mapHighlights(
  items: readonly { icon?: OfferHighlightItem['icon']; text: CloudSubscriptionLocalizedText }[],
  language: string,
): OfferHighlightItem[] {
  return items.flatMap((item) => {
    const text = resolveLocalizedPageText(item.text, language);
    return text ? [{ ...(item.icon ? { icon: item.icon } : {}), text }] : [];
  });
}

export function resolveSubscriptionPageView({
  config,
  language,
}: {
  config: CloudSubscriptionPageConfig;
  language: string;
}): ResolvedSubscriptionPageView {
  const background =
    config.background &&
    (config.background.image_url ||
      config.background.color ||
      config.background.overlay_opacity !== undefined)
      ? {
          ...(config.background.image_url ? { imageUrl: config.background.image_url } : {}),
          ...(config.background.color ? { color: config.background.color } : {}),
          ...(config.background.overlay_opacity !== undefined
            ? { overlayOpacity: config.background.overlay_opacity }
            : {}),
        }
      : undefined;

  const heroImage = config.hero_image
    ? {
        imageUrl: config.hero_image.image_url,
        ...(config.hero_image.aspect_ratio !== undefined
          ? { aspectRatio: config.hero_image.aspect_ratio }
          : {}),
      }
    : undefined;

  const blocks: ResolvedSubscriptionPageBlock[] = (config.blocks ?? []).flatMap((block) => {
    switch (block.type) {
      case 'media': {
        const caption = resolveLocalizedPageText(block.caption, language);
        return [
          {
            id: block.id,
            type: 'media',
            imageUrl: block.image_url,
            ...(block.aspect_ratio !== undefined ? { aspectRatio: block.aspect_ratio } : {}),
            ...(caption ? { caption } : {}),
          },
        ];
      }
      case 'highlights': {
        const items = mapHighlights(block.items, language);
        return items.length > 0 ? [{ id: block.id, type: 'highlights', items }] : [];
      }
      case 'note': {
        const text = resolveLocalizedPageText(block.text, language);
        return text ? [{ id: block.id, type: 'note', text }] : [];
      }
    }
  });

  const hasCustomHighlights = blocks.some((block) => block.type === 'highlights');
  const labelTemplate = resolveLocalizedPageText(config.cta?.label_template, language);
  const cta = config.cta
    ? {
        ...(labelTemplate ? { labelTemplate } : {}),
        variant: config.cta.variant ?? 'default',
        shape: config.cta.shape ?? 'pill',
        ...(config.cta.background_color ? { backgroundColor: config.cta.background_color } : {}),
        ...(config.cta.text_color ? { textColor: config.cta.text_color } : {}),
      }
    : undefined;

  return {
    ...(background ? { background } : {}),
    ...(heroImage ? { heroImage } : {}),
    blocks,
    hasCustomHighlights,
    ...(cta ? { cta } : {}),
  };
}
