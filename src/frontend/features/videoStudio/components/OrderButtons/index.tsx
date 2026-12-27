import ArrowDownIcon from '@cherrystudio/app-icons/icons/arrow-down';
import ArrowUpIcon from '@cherrystudio/app-icons/icons/arrow-up';
import { Button } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

export function OrderButtons({
  title,
  index,
  count,
  onMove,
}: {
  title: string;
  index: number;
  count: number;
  onMove(to: number): void;
}) {
  const { t } = useI18n();
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        icon={<ArrowUpIcon />}
        accessibilityLabel={t('common.moveUp', { name: title })}
        disabled={index === 0}
        onPress={() => onMove(index - 1)}
      />
      <Button
        size="sm"
        variant="ghost"
        icon={<ArrowDownIcon />}
        accessibilityLabel={t('common.moveDown', { name: title })}
        disabled={index === count - 1}
        onPress={() => onMove(index + 1)}
      />
    </>
  );
}
