import { createContext, type RefObject } from 'react';
import type { SharedValue } from 'react-native-reanimated';

import type { ComposerInputHandle, ComposerLabels, ComposerProps } from '../composer.types';

export type ComposerActionsContextValue = {
  canSend: boolean;
  labels: ComposerLabels;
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
  isMorphHeldSignal: SharedValue<boolean>;
  morphShift: SharedValue<number>;
  setMorphHeld: (held: boolean) => void;
};

export const ComposerInputContext = createContext<Pick<
  ComposerProps,
  'value' | 'onChangeText'
> | null>(null);
// The editor only needs to know whether Stop takes an extra slot.
export const ComposerSeparateStopContext = createContext(false);
export const ComposerActionsContext = createContext<ComposerActionsContextValue | null>(null);
export const ComposerFocusContext = createContext<ComposerFocusContextValue | null>(null);
export const ComposerMorphContext = createContext<ComposerMorphContextValue | null>(null);
