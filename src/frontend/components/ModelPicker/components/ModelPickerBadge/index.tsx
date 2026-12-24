import EyeIcon from '@cherrystudio/app-icons/icons/eye';
import { Badge } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

import type { ModelPickerBadge as ModelPickerBadgeValue } from '../../utils/modelPickerBadges';

/** A compact, inert visual mark; the containing row owns its spoken label. */
export function ModelPickerBadge({
  badge,
  testIDPrefix = 'model-picker-badge',
  variant = 'chip',
}: {
  badge: ModelPickerBadgeValue;
  testIDPrefix?: string;
  variant?: 'chip' | 'icon';
}) {
  const { t } = useI18n();
  const testID = `${testIDPrefix}-${badge}`;
  return badge === 'free' ? (
    <Badge label={t('models.badge.free')} tone="positive" testID={testID} />
  ) : (
    <Badge.Icon icon={EyeIcon} variant={variant === 'icon' ? 'plain' : 'filled'} testID={testID} />
  );
}
