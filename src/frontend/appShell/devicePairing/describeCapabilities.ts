import type { RemoteCapability } from '@cherrystudio/remote-protocol';

import type { Translate } from '@/frontend/i18n';

const LABEL_KEYS = {
  agent: 'settings.deviceConnections.capabilities.agent',
  configuration: 'settings.deviceConnections.capabilities.configuration',
} as const;

/** One line naming what the desktop granted this device. */
export function describeCapabilities(
  capabilities: readonly RemoteCapability[],
  t: Translate,
): string {
  if (capabilities.length === 0) return t('settings.deviceConnections.capabilities.none');
  return capabilities.map((capability) => t(LABEL_KEYS[capability])).join(' · ');
}
