import { useState } from 'react';

import type { ProviderConfigurationActions } from '@/frontend/types/providerConfiguration';
import {
  removeProviderExtraHeader,
  replaceProviderExtraHeader,
  validateProviderExtraHeaderDraft,
} from '@/shared/utils/providerExtraHeaders';

import { useProviderSheetSave } from './useProviderSheetSave';

export type ProviderHeaderSheetState = {
  isNameTouched: boolean;
  isNew: boolean;
  isValueTouched: boolean;
  name: string;
  open: boolean;
  originalName: string | null;
  value: string;
};

/**
 * The header sheet edits a copy so adding, renaming, editing, or deleting a header
 * writes once when the user confirms rather than persisting half-typed input.
 */
export function useProviderHeaderSheet(
  extraHeaders: Readonly<Record<string, string>>,
  actions: Pick<ProviderConfigurationActions, 'setExtraHeaders'>,
) {
  const [state, setState] = useState<ProviderHeaderSheetState | null>(null);
  const validation = state
    ? validateProviderExtraHeaderDraft(
        { name: state.name, value: state.value },
        extraHeaders,
        state.originalName ?? undefined,
      )
    : {};
  const hasError = Boolean(validation.nameError || validation.valueError);

  function startAdd() {
    setState({
      isNameTouched: false,
      isNew: true,
      isValueTouched: false,
      name: '',
      open: true,
      originalName: null,
      value: '',
    });
  }

  function startEdit(name: string, value: string) {
    setState({
      isNameTouched: true,
      isNew: false,
      isValueTouched: true,
      name,
      open: true,
      originalName: name,
      value,
    });
  }

  function change(updates: { name?: string; value?: string }) {
    setState(
      (current) =>
        current && {
          ...current,
          ...(updates.name !== undefined ? { name: updates.name, isNameTouched: true } : {}),
          ...(updates.value !== undefined ? { value: updates.value, isValueTouched: true } : {}),
        },
    );
  }

  // Keep the last draft while the sheet animates closed.
  function close() {
    setState((current) => current && { ...current, open: false });
  }

  const save = useProviderSheetSave(close);

  function submit() {
    if (!state?.open || hasError) return;
    const nextHeaders = replaceProviderExtraHeader(
      extraHeaders,
      state.name,
      state.value,
      state.originalName ?? undefined,
    );
    save.submit(() => actions.setExtraHeaders(nextHeaders));
  }

  function remove() {
    if (!state?.open || state.isNew || !state.originalName) return;
    const nextHeaders = removeProviderExtraHeader(extraHeaders, state.originalName);
    save.submit(() => actions.setExtraHeaders(nextHeaders));
  }

  return {
    change,
    close,
    hasError,
    isSaving: save.isSaving,
    nameError: validation.nameError,
    remove,
    startAdd,
    startEdit,
    state,
    submit,
    valueError: validation.valueError,
  };
}
