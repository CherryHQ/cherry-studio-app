import { randomUUID } from 'expo-crypto';
import { useSyncExternalStore } from 'react';
import * as z from 'zod';

import { cacheService } from '@/frontend/data/CacheService';

const SubscriptionSheetRequestSchema = z.object({
  source: z.enum([
    'settings',
    'usage',
    'sidebar',
    'model_picker',
    'provider_detail',
    'chat_error',
    'notifications',
  ]),
  modelId: z.string().optional(),
  modelName: z.string().optional(),
  planId: z.string().optional(),
});

export type SubscriptionSheetRequest = Readonly<z.infer<typeof SubscriptionSheetRequestSchema>>;
export type SubscriptionSheetSource = SubscriptionSheetRequest['source'];

export const SUBSCRIPTION_ROUTE_PATH = '/subscription';
const LOGIN_RETURN_KEY = 'cloud.subscription_login_return';

export function rememberSubscriptionLoginReturn(
  destination: string,
  request: SubscriptionSheetRequest,
): string {
  const separator = destination.includes('?') ? '&' : '?';
  const href = `${destination}${separator}subscriptionReturn=${randomUUID()}`;
  cacheService.setPersist(LOGIN_RETURN_KEY, { href, request });
  return href;
}

export function clearSubscriptionLoginReturn(): void {
  cacheService.setPersist(LOGIN_RETURN_KEY, null);
}

export function matchesSubscriptionLoginReturn(pathname: string, token?: string): boolean {
  const href = cacheService.getPersist(LOGIN_RETURN_KEY)?.href;
  if (typeof href !== 'string' || !token) return false;
  const [destination, query] = href.split('?');
  return destination === pathname && new URLSearchParams(query).get('subscriptionReturn') === token;
}

export function consumeSubscriptionLoginReturn(
  pathname: string,
  token?: string,
): SubscriptionSheetRequest | undefined {
  if (!matchesSubscriptionLoginReturn(pathname, token)) return undefined;
  const request = cacheService.getPersist(LOGIN_RETURN_KEY)?.request;
  clearSubscriptionLoginReturn();
  const result = SubscriptionSheetRequestSchema.safeParse(request);
  return result.success ? result.data : undefined;
}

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
