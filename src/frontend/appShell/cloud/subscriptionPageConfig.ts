import type {
  OfferBackground,
  OfferDualColor,
  OfferHighlightItem,
} from '@cherrystudio/ui/components';

import type {
  CloudSubscriptionLocalizedText,
  CloudSubscriptionPageConfig,
} from '@/shared/contracts/cloud';

export type ResolvedSubscriptionPageSection =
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
      type: 'allowances';
      visible: boolean;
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
  hint?: string;
}>;

export type ResolvedSubscriptionPageView = Readonly<{
  background?: OfferBackground;
  headerTitle?: string;
  hero?: Readonly<{
    imageUrl?: string;
    imageAspectRatio?: number;
    badge?: string;
    title?: string;
    subtitle?: string;
  }>;
  sections: readonly ResolvedSubscriptionPageSection[];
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
  planId,
  language,
}: {
  config: CloudSubscriptionPageConfig;
  planId?: string;
  language: string;
}): ResolvedSubscriptionPageView {
  const override = planId ? config.plan_overrides?.[planId] : undefined;
  const overrideHighlights = override?.highlights
    ? mapHighlights(override.highlights, language)
    : undefined;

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

  const headerTitle = resolveLocalizedPageText(config.header?.title, language);

  const heroImageUrl = override?.hero_image_url ?? config.hero?.image_url;
  const heroAspectRatio = config.hero?.image_aspect_ratio;
  const heroBadge = resolveLocalizedPageText(override?.badge ?? config.hero?.badge, language);
  const heroTitle = resolveLocalizedPageText(override?.title ?? config.hero?.title, language);
  const heroSubtitle = resolveLocalizedPageText(
    override?.subtitle ?? config.hero?.subtitle,
    language,
  );
  const hero =
    heroImageUrl || heroAspectRatio !== undefined || heroBadge || heroTitle || heroSubtitle
      ? {
          ...(heroImageUrl ? { imageUrl: heroImageUrl } : {}),
          ...(heroAspectRatio !== undefined ? { imageAspectRatio: heroAspectRatio } : {}),
          ...(heroBadge ? { badge: heroBadge } : {}),
          ...(heroTitle ? { title: heroTitle } : {}),
          ...(heroSubtitle ? { subtitle: heroSubtitle } : {}),
        }
      : undefined;

  const sections: ResolvedSubscriptionPageSection[] = config.sections.flatMap((section) => {
    switch (section.type) {
      case 'media': {
        const caption = resolveLocalizedPageText(section.caption, language);
        return [
          {
            id: section.id,
            type: 'media',
            imageUrl: section.image_url,
            ...(section.aspect_ratio !== undefined ? { aspectRatio: section.aspect_ratio } : {}),
            ...(caption ? { caption } : {}),
          },
        ];
      }
      case 'highlights': {
        const items =
          overrideHighlights && overrideHighlights.length > 0
            ? overrideHighlights
            : mapHighlights(section.items, language);
        return items.length > 0 ? [{ id: section.id, type: 'highlights', items }] : [];
      }
      case 'allowances':
        return [{ id: section.id, type: 'allowances', visible: section.visible }];
      case 'note': {
        const text = resolveLocalizedPageText(section.text, language);
        return text ? [{ id: section.id, type: 'note', text }] : [];
      }
    }
  });

  const labelTemplate = resolveLocalizedPageText(
    override?.cta_label_template ?? config.cta?.label_template,
    language,
  );
  const hint = resolveLocalizedPageText(config.cta?.hint, language);
  const cta =
    config.cta || labelTemplate
      ? {
          ...(labelTemplate ? { labelTemplate } : {}),
          variant: config.cta?.variant ?? 'default',
          shape: config.cta?.shape ?? 'pill',
          ...(config.cta?.background_color ? { backgroundColor: config.cta.background_color } : {}),
          ...(config.cta?.text_color ? { textColor: config.cta.text_color } : {}),
          ...(hint ? { hint } : {}),
        }
      : undefined;

  return {
    ...(background ? { background } : {}),
    ...(headerTitle ? { headerTitle } : {}),
    ...(hero ? { hero } : {}),
    sections,
    ...(cta ? { cta } : {}),
  };
}
