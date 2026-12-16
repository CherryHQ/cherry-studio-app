import type { BatchAction } from '@cherrystudio/ui/components';
export type SelectionToolbarAction = BatchAction;
export type SelectionToolbarProps = {
  actions?: readonly SelectionToolbarAction[];
  allSelected: boolean;
  isPending: boolean;
  onDelete: () => void;
  onToggleAll: () => void;
  selectedCount: number;
  selectableCount: number;
};
