import { createContext, type RefObject, use } from 'react';
import type { SharedValue } from 'react-native-reanimated';

import type { ComposerInputHandle, ComposerLabels } from '../composer.types';

export type ComposerStateContextValue = {
  canSend: boolean;
  labels: ComposerLabels;
  streaming: boolean;
};

export type ComposerActionsContextValue = {
  changeText: (text: string) => void;
  send: () => void;
  stop?: () => void;
};

export type ComposerFieldFocusRect = {
  height: number;
  left: number;
  right: number;
  top: number;
};

export type ComposerFocusContextValue = {
  clearFieldFocusRect: (owner: object) => void;
  focusInput: () => void;
  registerInput: (
    input: RefObject<ComposerInputHandle | null>,
    isFocused: RefObject<boolean>,
  ) => () => void;
  setFieldFocusRect: (owner: object, rect: ComposerFieldFocusRect) => void;
};

export type ComposerMorphContextValue = {
  isMorphHeld: boolean;
  morphShift: SharedValue<number>;
  setMorphHeld: (held: boolean) => void;
};

// Separate contexts rather than one object: `value` changes on every keystroke, so
// only the input subscribes to it; send-button chrome reads `canSend`/`streaming`
// without re-rendering per character; toolbar tools read only the actions half;
// and focus coordination stays stable across edits and state changes.
export const ComposerValueContext = createContext<string | null>(null);
export const ComposerStateContext = createContext<ComposerStateContextValue | null>(null);
export const ComposerActionsContext = createContext<ComposerActionsContextValue | null>(null);
export const ComposerFocusContext = createContext<ComposerFocusContextValue | null>(null);
export const ComposerMorphContext = createContext<ComposerMorphContextValue | null>(null);

export function useComposerValue(part: string): string {
  const value = use(ComposerValueContext);

  if (value === null) {
    throw new Error(`${part} must be rendered inside a Composer`);
  }

  return value;
}

export function useComposerState(part: string): ComposerStateContextValue {
  const context = use(ComposerStateContext);

  if (!context) {
    throw new Error(`${part} must be rendered inside a Composer`);
  }

  return context;
}

export function useComposerActions(part: string): ComposerActionsContextValue {
  const context = use(ComposerActionsContext);

  if (!context) {
    throw new Error(`${part} must be rendered inside a Composer`);
  }

  return context;
}
