import type { FetchFunction } from '@earendil-works/pi-ai';

/**
 * A gateway can refuse a session token before it expires. Renew it and repeat the request once;
 * if that cannot help, the gateway's first answer stands.
 */
export function withSessionRenewal(
  fetch: FetchFunction,
  token: string,
  renew: (rejectedToken: string) => Promise<string | undefined>,
): FetchFunction {
  return async (input, init) => {
    const response = await fetch(input, init);
    if (response.status !== 401) return response;
    const renewed = await renew(token).catch(() => undefined);
    if (!renewed || renewed === token) return response;
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${renewed}`);
    return fetch(input, { ...init, headers });
  };
}
