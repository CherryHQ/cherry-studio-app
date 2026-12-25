import { PROVIDER_ID_ALIASES as DESKTOP_PROVIDER_ID_ALIASES } from '../icons/desktop-routing';

export const PROVIDER_ID_ALIASES: Readonly<Record<string, string>> = {
  ...DESKTOP_PROVIDER_ID_ALIASES,
  // Cherry Cloud subscription models without their own artwork, such as Auto, show the official Cherry mark.
  // Mirrors desktop PR #26737 until the next `pnpm design:sync`.
  'cherryai-subscription': 'cherry',
  // AMD GPU Cloud Global reuses the AMD GPU Cloud artwork until the next `pnpm design:sync`.
  'amd-tokenlab': 'radeon-cloud',
  // Volcengine Speech reuses the Volcengine artwork until the next `pnpm design:sync`.
  'volcengine-speech': 'volcengine',
};
