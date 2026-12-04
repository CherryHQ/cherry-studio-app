import { isEnterpriseProfile } from '@/shared/data/activeProfile';

const COMMUNITY_LOGO = require('@/assets/cherry-studio-logo.png');
const COMMUNITY_DARK_LOGO = require('@/assets/icon-dark.png');
const ENTERPRISE_LOGO = require('@/assets/enterprise-logo.png');

/** Profile selection is fixed before React loads; switching spaces reloads this runtime. */
export function getAppLogo(theme?: 'light' | 'dark') {
  if (isEnterpriseProfile()) return ENTERPRISE_LOGO;
  return theme === 'dark' ? COMMUNITY_DARK_LOGO : COMMUNITY_LOGO;
}
