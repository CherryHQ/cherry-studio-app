import { useSyncExternalStore } from 'react';

export type SubscriptionSheetSource =
  | 'settings'
  | 'usage'
  | 'sidebar'
  | 'model_picker'
  | 'provider_detail'
  | 'chat_error';

export type SubscriptionSheetRequest = Readonly<{
  source: SubscriptionSheetSource;
  modelId?: string;
  modelName?: string;
  planId?: string;
}>;

export type SubscriptionSheetState = Readonly<{
  open: boolean;
  request: SubscriptionSheetRequest | null;
}>;

const CLOSED_STATE: SubscriptionSheetState = { open: false, request: null };
const listeners = new Set<() => void>();
let state = CLOSED_STATE;

function setSubscriptionSheetState(nextState: SubscriptionSheetState): void {
  if (state === nextState) return;
  state = nextState;
  for (const listener of [...listeners]) listener();
}

export function openSubscriptionSheet(request: SubscriptionSheetRequest): void {
  setSubscriptionSheetState({ open: true, request: { ...request } });
}

export function closeSubscriptionSheet(): void {
  setSubscriptionSheetState(CLOSED_STATE);
}

export function getSubscriptionSheetState(): SubscriptionSheetState {
  return state;
}

export function subscribeSubscriptionSheet(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSubscriptionSheetState(): SubscriptionSheetState {
  return useSyncExternalStore(
    subscribeSubscriptionSheet,
    getSubscriptionSheetState,
    getSubscriptionSheetState,
  );
}

export function resetSubscriptionSheetStore(): void {
  closeSubscriptionSheet();
}
