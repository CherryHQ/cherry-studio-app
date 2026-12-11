import { PROVIDER_ID_ALIASES as DESKTOP_PROVIDER_ID_ALIASES } from '../icons/desktop-routing';

export const PROVIDER_ID_ALIASES: Readonly<Record<string, string>> = {
  ...DESKTOP_PROVIDER_ID_ALIASES,
  // Cherry Cloud subscription models without their own artwork, such as Auto, show the official Cherry mark.
  // Mirrors desktop PR #26737 until the next `pnpm design:sync`.
  'cherryai-subscription': 'cherry',
};
