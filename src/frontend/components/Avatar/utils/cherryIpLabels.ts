import type { CherryIpColorId, CherryIpOutfitId } from '@cherrystudio/cherry-avatar';

import type { TextKey } from '@/frontend/i18n';

export const CHERRY_IP_OUTFIT_LABEL_KEYS: Record<CherryIpOutfitId, TextKey> = {
  sprout: 'agent.avatar.outfits.sprout',
  flame: 'agent.avatar.outfits.flame',
  whale: 'agent.avatar.outfits.whale',
  orbit: 'agent.avatar.outfits.orbit',
  spirit: 'agent.avatar.outfits.spirit',
  ghost: 'agent.avatar.outfits.ghost',
  spark: 'agent.avatar.outfits.spark',
  mochi: 'agent.avatar.outfits.mochi',
  visor: 'agent.avatar.outfits.visor',
  fox: 'agent.avatar.outfits.fox',
  cloud: 'agent.avatar.outfits.cloud',
};

export const CHERRY_IP_COLOR_LABEL_KEYS: Record<CherryIpColorId, TextKey> = {
  cherry: 'agent.avatar.colors.cherry',
  cobalt: 'agent.avatar.colors.cobalt',
  ink: 'agent.avatar.colors.ink',
  emerald: 'agent.avatar.colors.emerald',
  amber: 'agent.avatar.colors.amber',
  violet: 'agent.avatar.colors.violet',
  cyan: 'agent.avatar.colors.cyan',
  pink: 'agent.avatar.colors.pink',
};
