import { Picker, SearchField, type SearchFieldProps } from '@cherrystudio/ui/components';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import type { SearchRowProps } from './InlineSearch.types';

/** Content-owned search row backed by CherryUI SearchField and Picker.Search. */
export function SearchRow({
  accessibilityLabel,
  autoFocus,
  clearAccessibilityLabel,
  disabled,
  fieldTrailing,
  leadingIcon,
  maxLength,
  onBlur,
  onChangeText,
  onClear,
  onFocus,
  onSubmit,
  placeholder,
  placement = 'embedded',
  testID,
  trailing,
  value,
  variant = 'surface',
}: SearchRowProps) {
  const { t } = useTranslation();
  const resolvedPlaceholder = placeholder ?? t('navigation.search');
  const lastValueRef = useRef(value);
  useLayoutEffect(() => {
    lastValueRef.current = value;
  }, [value]);

  const handleChangeText = useCallback(
    (nextValue: string) => {
      const clamped = maxLength !== undefined ? nextValue.slice(0, maxLength) : nextValue;
      lastValueRef.current = clamped;
      onChangeText(clamped);
    },
    [maxLength, onChangeText],
  );

  const handleClear = useCallback(() => {
    if (lastValueRef.current !== '') {
      lastValueRef.current = '';
      onChangeText('');
    }
    onClear?.();
  }, [onChangeText, onClear]);

  const handleSubmitEditing = useCallback(() => {
    onSubmit?.(lastValueRef.current);
  }, [onSubmit]);

  const fieldProps: SearchFieldProps = {
    accessibilityLabel: accessibilityLabel ?? resolvedPlaceholder,
    clearAccessibilityLabel: clearAccessibilityLabel ?? t('common.clear'),
    onChangeText: handleChangeText,
    onClear: handleClear,
    placeholder: resolvedPlaceholder,
    value,
    variant,
  };
  if (autoFocus !== undefined) fieldProps.autoFocus = autoFocus;
  if (disabled !== undefined) fieldProps.disabled = disabled;
  if (fieldTrailing !== undefined) fieldProps.trailing = fieldTrailing;
  if (leadingIcon !== undefined) fieldProps.leadingIcon = leadingIcon;
  if (maxLength !== undefined) fieldProps.maxLength = maxLength;
  if (onBlur) fieldProps.onBlur = onBlur;
  if (onFocus) fieldProps.onFocus = onFocus;
  if (onSubmit) fieldProps.onSubmitEditing = handleSubmitEditing;
  if (testID !== undefined) fieldProps.testID = testID;

  return (
    <Picker.Search placement={placement} trailing={trailing}>
      <SearchField {...fieldProps} />
    </Picker.Search>
  );
}
