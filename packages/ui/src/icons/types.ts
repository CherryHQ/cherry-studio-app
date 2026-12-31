import type { GENERAL_ICONS } from '../icons-webp/general';
import type { LAUNCHPAD_ICONS } from '../icons-webp/launchpad';
import type { MODEL_ICONS } from '../icons-webp/models';
import type { PROVIDER_ICONS } from '../icons-webp/providers';
import type { IconSource } from '../icons-webp/types';

export type { IconSource };

/** A built-in mark may need an inset after the source canvas was trimmed. */
export type BrandIconSource = IconSource & {
  fit?: { rounded: number; circle: number };
};

export type GeneralIconKey = keyof typeof GENERAL_ICONS;
export type LaunchpadIconKey = keyof typeof LAUNCHPAD_ICONS;
export type ModelIconKey = keyof typeof MODEL_ICONS;
export type ProviderIconKey = keyof typeof PROVIDER_ICONS;
