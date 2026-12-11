import type { ReactNode } from 'react';

import type { BottomSheetSize } from '../bottom-sheet';

export type IconPickerItem<TValue extends string = string> = {
  accessibilityLabel?: string;
  keywords?: readonly string[];
  label?: string;
  renderIcon: (context: { selected: boolean; size: number }) => ReactNode;
  value: TValue;
};

export type IconPickerSection<TValue extends string = string> = {
  id: string;
  items: readonly IconPickerItem<TValue>[];
  title?: string;
};

export type IconPickerSearchConfig = {
  accessibilityLabel?: string;
  clearAccessibilityLabel: string;
  emptyDescription?: string;
  emptyTitle: string;
  placeholder: string;
};

export type IconPickerBottomSheetProps<TValue extends string = string> = {
  headerAction?: ReactNode;
  iconSize?: number;
  items?: readonly IconPickerItem<TValue>[];
  onClose: () => void;
  onClosed?: () => void;
  onSelect: (value: TValue) => void;
  open: boolean;
  search?: IconPickerSearchConfig;
  sections?: readonly IconPickerSection<TValue>[];
  selectedValue: TValue | null;
  size?: BottomSheetSize;
  testID?: string;
  title: string;
};
