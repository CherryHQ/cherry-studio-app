import { createContext, use } from 'react';

import type { ComposerLabels } from '../composer.types';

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

// Three contexts rather than one object: `value` changes on every keystroke, so
// only the input subscribes to it; send-button chrome reads `canSend`/`streaming`
// without re-rendering per character; and toolbar tools read only the actions half.
export const ComposerValueContext = createContext<string | null>(null);
export const ComposerStateContext = createContext<ComposerStateContextValue | null>(null);
export const ComposerActionsContext = createContext<ComposerActionsContextValue | null>(null);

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
