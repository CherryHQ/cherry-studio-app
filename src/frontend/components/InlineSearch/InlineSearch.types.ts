import type { PickerSearchProps, SearchFieldProps } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';

export type InlineSearchLayout = 'embedded' | 'screen';

export type SearchRowProps = {
  accessibilityLabel?: string;
  autoFocus?: boolean;
  clearAccessibilityLabel?: string;
  disabled?: boolean;
  fieldTrailing?: ReactNode;
  leadingIcon?: ReactNode;
  maxLength?: number;
  onBlur?: () => void;
  onChangeText: (value: string) => void;
  onClear?: () => void;
  onFocus?: () => void;
  onSubmit?: (value: string) => void;
  placeholder?: string;
  placement?: PickerSearchProps['placement'];
  testID?: string;
  trailing?: ReactNode;
  value: string;
  variant?: SearchFieldProps['variant'];
};

export type InlineSearchProps = {
  /**
   * Keeps the iOS navigation bar and its header actions visible while searching when `false`.
   * Defaults to `true`, matching UIKit `UISearchController` focus behavior.
   */
  hideNavigationBar?: boolean;
  layout?: InlineSearchLayout;
  leadingIcon?: ReactNode;
  maxLength?: number;
  onBlur?: () => void;
  onCancel?: () => void;
  /**
   * Called with the current query on every edit, including clears.
   *
   * The caller owns the query, including across window-size changes. Content
   * fields bind `value` directly; native iOS search uses its command ref.
   */
  onChangeText: (value: string) => void;
  onClear?: () => void;
  onFocus?: () => void;
  onSubmit?: (value: string) => void;
  placeholder?: string;
  testID?: string;
  trailing?: ReactNode;
  value: string;
};
