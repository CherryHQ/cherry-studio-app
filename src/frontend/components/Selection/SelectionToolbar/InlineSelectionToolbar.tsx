import { Toolbar } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { useHideFloatingDock } from '@/frontend/appShell/navigationShell/state';

import type { SelectionToolbarProps } from './types';

/** Floating batch actions drawn by the app: Android's bar, and iOS where no native toolbar exists. */
export function InlineSelectionToolbar({
  actions,
  allSelected,
  isPending,
  onDelete,
  onToggleAll,
  selectedCount,
  selectableCount,
}: SelectionToolbarProps) {
  const { t } = useTranslation();

  useHideFloatingDock(true);
  const isDeleteDisabled = selectedCount === 0 || isPending;
  const selectionLabel = t(
    allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll',
  );
  const isToggleAllDisabled = isPending || selectableCount === 0;

  return (
    <Toolbar.Batch
      testID="selection-toolbar"
      toggle={{ label: selectionLabel, disabled: isToggleAllDisabled, onPress: onToggleAll }}
      actions={actions?.map((action) => ({
        ...action,
        disabled: isDeleteDisabled || action.disabled,
      }))}
      destructive={{ label: t('common.delete'), disabled: isDeleteDisabled, onPress: onDelete }}
    />
  );
}
