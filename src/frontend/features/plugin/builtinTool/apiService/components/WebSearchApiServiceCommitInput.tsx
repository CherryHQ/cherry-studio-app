import {
  Input,
  type InputKeyboardType,
  type InputPasswordVisibilityAccessibilityLabels,
} from '@cherrystudio/ui/components';
import { useCallback } from 'react';
import type { TextInputEndEditingEvent } from 'react-native';

import { useTextCommitDraft } from '@/frontend/hooks/useTextCommitDraft';

type WebSearchApiServiceCommitInputProps = {
  accessibilityLabel: string;
  keyboardType?: InputKeyboardType;
  onCommit: (value: string) => void;
  onDraftChange?: (value: string) => void;
  placeholder: string;
  /** Masks the text behind a visibility toggle. */
  secret?: InputPasswordVisibilityAccessibilityLabels;
  value: string;
};

/** A settings field that saves when editing ends rather than on every keystroke. */
export function WebSearchApiServiceCommitInput({
  accessibilityLabel,
  keyboardType,
  onCommit,
  onDraftChange,
  placeholder,
  secret,
  value,
}: WebSearchApiServiceCommitInputProps) {
  const { value: draftValue, change, commit } = useTextCommitDraft(value, onCommit);
  const handleChangeText = useCallback(
    (nextValue: string) => {
      change(nextValue);
      onDraftChange?.(nextValue);
    },
    [change, onDraftChange],
  );
  const handleEndEditing = useCallback(
    (event: TextInputEndEditingEvent) => commit(event.nativeEvent.text),
    [commit],
  );
  const handleCommitEvent = useCallback(() => commit(), [commit]);

  const inputProps = {
    accessibilityLabel,
    lineBreakModeIOS: 'clip',
    numberOfLines: 1,
    onBlur: handleCommitEvent,
    onChangeText: handleChangeText,
    onEndEditing: handleEndEditing,
    onSubmitEditing: handleCommitEvent,
    placeholder,
    returnKeyType: 'done',
    selectTextOnFocus: true,
    value: draftValue,
  } as const;

  return secret ? (
    <Input
      {...inputProps}
      blurOnVisibilityToggle
      type="password"
      visibilityAccessibilityLabels={secret}
    />
  ) : (
    <Input {...inputProps} autoCapitalize="none" autoCorrect={false} keyboardType={keyboardType} />
  );
}
