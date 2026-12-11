import { loggerService } from '@logger';
import * as z from 'zod';

import { createHttpClient, type HttpClient, isHttpError } from '@/backend/services/http';
import { defaultAppHeaders } from '@/backend/utils/defaultAppHeaders';
import type { AccountRegion } from '@/shared/contracts/account';
import {
  CloudAccessError,
  CloudAccountSchema,
  type CloudDistributionChannel,
} from '@/shared/contracts/cloud';
import { RelayAdmissionError } from '@/shared/contracts/relayAdmission';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

import { cloudSignatureHeaders, type CloudDevice } from './cloudDevice';
import {
  CloudGatewayRequestError,
  cloudRetryDeadline,
  decodeCloudControlPlaneError,
  isTerminalCloudAccountCode,
} from './cloudGatewayError';
import {
  officialRelayCloudOrigin,
  readOfficialRelayGrant,
  relayGrantFailure,
  type OfficialRelayGrant,
} from './officialRelayGrant';

const logger = loggerService.withContext('CloudSession');

const TokenSetSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  session_id: z.string().min(1),
  expires_in: z.number().positive(),
});
type Tokens = z.infer<typeof TokenSetSchema> & { expiresAt: number; deviceId: string };
type SignedRequestOptions = { fresh?: boolean; logPath?: string; timeoutMs?: number };
type SignedRequest = SignedRequestOptions &
  ({ method: 'GET'; path: string } | { method: 'POST'; path: string; body?: string });
export interface CloudIdentity {
  key: string;
  profileId: string;
  apiOrigin?: string;
  region?: AccountRegion;
  justSignedIn?: boolean;
}
export interface CloudIdentitySource {
  getIdentity(): CloudIdentity | null;
  isRestoring?(): boolean;
  getTokens(key: string): Promise<{ accessToken: string; idToken: string }>;
  getGuestCatalogOrigin?(signal: AbortSignal): Promise<string>;
  subscribe(listener: () => void): () => void;
}

/** One identity generation. Product tokens live only here, never in SQLite or frontend state. */
export class CloudSession {
  private tokens: Tokens | undefined;
  private entering: { promise: Promise<Tokens>; refreshing: boolean } | undefined;
  private readonly http: HttpClient;
  private readonly retryUntil = new Map<string, number>();
  private relayGrant: ReturnType<typeof readOfficialRelayGrant> | undefined;
  private pendingRelayGrant: Promise<ReturnType<typeof readOfficialRelayGrant>> | undefined;

  constructor(
    readonly origin: string,
    private readonly identity: CloudIdentity,
    private readonly source: CloudIdentitySource,
    private readonly device: CloudDevice,
    private readonly version: string,
    readonly signal: AbortSignal,
    private readonly distributionChannel: CloudDistributionChannel | null = null,
  ) {
    this.signal.addEventListener(
      'abort',
      () => {
        this.relayGrant = undefined;
        this.pendingRelayGrant = undefined;
      },
      { once: true },
    );
    this.http = createHttpClient({
      serviceName: 'CloudSession',
      operation: 'cloud.session',
      baseUrl: origin,
      headers: defaultAppHeaders(),
      timeoutMs: 20_000,
      errorDecoder: decodeCloudControlPlaneError,
    });
  }

  assertCurrent(): void {
    this.signal.throwIfAborted();
    const current = this.source.getIdentity();
    if (current?.key !== this.identity.key || current.apiOrigin !== this.identity.apiOrigin)
      throw new CloudAccessError('signed_out');
  }

  async get(path: string, options?: SignedRequestOptions): Promise<unknown> {
    return this.requestSigned({ method: 'GET', path, ...options });
  }

  async postEmpty(path: string, options?: SignedRequestOptions): Promise<unknown> {
    return this.requestSigned({ method: 'POST', path, ...options });
  }

  async postJson<T = unknown>(
    path: string,
    body: unknown,
    options?: SignedRequestOptions,
  ): Promise<T> {
    const serialized = JSON.stringify(body ?? {});
    if (serialized === undefined) throw new TypeError('Expected a JSON request body');
    return this.requestSigned<T>({ method: 'POST', path, body: serialized, ...options });
  }

  async reenter(): Promise<void> {
    this.assertCurrent();
    this.tokens = undefined;
    if (this.entering?.refreshing) {
      // A rotation already on the wire must finish before device entry replaces its tokens.
      const promise = this.entering.promise
        .catch((error: unknown) => {
          if (isHttpError(error) && isTerminalCloudAccountCode(error.code)) throw error;
        })
        .then(() => {
          this.assertCurrent();
          this.tokens = undefined;
          return this.enterOrRefresh();
        });
      this.trackEntry(promise, false);
    }
    await this.ensureTokens();
  }

  async getRelayGrant(audience: string, rejectedGrant?: string): Promise<OfficialRelayGrant> {
    this.assertCurrent();
    if (officialRelayCloudOrigin(audience) !== this.origin)
      throw new RelayAdmissionError('relay-region-mismatch');
    if (rejectedGrant !== undefined && this.relayGrant?.value === rejectedGrant)
      this.relayGrant = undefined;
    if (this.relayGrant && this.relayGrant.expiresAt > Date.now() + 15_000)
      return { value: this.relayGrant.value, signal: this.signal };

    this.pendingRelayGrant ??= this.postEmpty('/api/v1/relay/grants')
      .then((response) => {
        this.assertCurrent();
        return (this.relayGrant = readOfficialRelayGrant(response, audience));
      })
      .catch((error: unknown) => {
        this.assertCurrent();
        if (isHttpError(error) && error.status && error.status >= 500) {
          logger.warn('Relay grant service unavailable', {
            status: error.status,
            requestId: diagnosticIdentifier(error.requestId),
          });
        }
        throw relayGrantFailure(error);
      })
      .finally(() => {
        this.pendingRelayGrant = undefined;
      });

    const grant = await this.pendingRelayGrant;
    this.assertCurrent();
    return { value: grant.value, signal: this.signal };
  }

  private async requestSigned<T>({ fresh, ...request }: SignedRequest): Promise<T> {
    const { method, path } = request;
    const retryKey = request.logPath ?? path;
    const body = request.method === 'POST' ? request.body : undefined;
    if ((this.retryUntil.get(retryKey) ?? 0) > Date.now())
      throw new CloudGatewayRequestError(429, 'RATE_LIMITED');
    for (let attempt = 0; ; attempt++) {
      const headers = await this.headers(method, path, body);
      if (fresh) headers['cache-control'] = 'no-cache, no-store';
      if (body !== undefined) headers['content-type'] = 'application/json';
      try {
        const response = await this.http.request<T>({
          ...request,
          headers,
          signal: this.signal,
          redirect: 'error',
          credentials: 'omit',
          maxResponseBytes: 2 * 1024 * 1024,
        });
        this.assertCurrent();
        return response.data;
      } catch (error) {
        this.assertCurrent();
        if (!isHttpError(error)) throw error;
        if (attempt === 0 && this.recoverRequest(error.status, error.code, headers.authorization))
          continue;
        if (error.status === 429)
          this.retryUntil.set(
            retryKey,
            Math.max(
              this.retryUntil.get(retryKey) ?? 0,
              cloudRetryDeadline(error.retryAfter, Date.now()),
            ),
          );
        throw error;
      }
    }
  }

  /** A late rejection for an old access token must not invalidate an already rotated session. */
  recoverRequest(
    status: number | undefined,
    code: string | undefined,
    authorization?: string,
  ): boolean {
    if (status === 409 && code === 'REQUEST_REPLAYED') return true;
    if (
      status !== 401 ||
      (code !== 'AUTH_REQUIRED' && code !== 'SESSION_EXPIRED' && code !== 'REAUTH_REQUIRED')
    )
      return false;
    if (this.tokens && authorization === `Bearer ${this.tokens.access_token}`) {
      if (code === 'REAUTH_REQUIRED') this.tokens = undefined;
      else this.tokens.expiresAt = 0;
    }
    return true;
  }

  async headers(
    method: string,
    path: string,
    body = '',
    idempotencyKey = '',
  ): Promise<Record<string, string>> {
    const tokens = await this.ensureTokens();
    this.assertCurrent();
    return {
      ...defaultAppHeaders(),
      authorization: `Bearer ${tokens.access_token}`,
      ...cloudSignatureHeaders(this.device, tokens.deviceId, method, path, body, idempotencyKey),
    };
  }

  /** Best effort on account replacement; never refresh or reopen a closed identity. */
  async revoke(): Promise<void> {
    const tokens = this.tokens;
    this.tokens = undefined;
    if (!tokens) return;
    const path = '/api/v1/product-sessions/current';
    await this.http.request({
      method: 'DELETE',
      path,
      redirect: 'error',
      credentials: 'omit',
      timeoutMs: 5000,
      headers: {
        authorization: `Bearer ${tokens.access_token}`,
        ...cloudSignatureHeaders(this.device, tokens.deviceId, 'DELETE', path),
      },
    });
  }

  private async ensureTokens(): Promise<Tokens> {
    this.assertCurrent();
    if (this.entering) return this.entering.promise;
    if (this.tokens && this.tokens.expiresAt > Date.now() + 60_000) return this.tokens;
    return this.trackEntry(this.enterOrRefresh(), this.tokens !== undefined);
  }

  private trackEntry(work: Promise<Tokens>, refreshing: boolean): Promise<Tokens> {
    const promise = work.finally(() => {
      if (this.entering?.promise === promise) this.entering = undefined;
    });
    this.entering = { promise, refreshing };
    return promise;
  }

  private async enterOrRefresh(): Promise<Tokens> {
    const previous = this.tokens;
    if (previous) {
      const path = '/api/v1/product-sessions/refresh';
      const body = JSON.stringify({
        session_id: previous.session_id,
        refresh_token: previous.refresh_token,
      });
      try {
        const response = await this.http.request({
          method: 'POST',
          path,
          body,
          signal: this.signal,
          redirect: 'error',
          credentials: 'omit',
          headers: {
            'content-type': 'application/json',
            ...cloudSignatureHeaders(this.device, previous.deviceId, 'POST', path, body),
          },
          maxResponseBytes: 1024 * 1024,
        });
        this.assertCurrent();
        const { token_set } = z.object({ token_set: TokenSetSchema }).parse(response.data);
        return (this.tokens = {
          ...token_set,
          deviceId: previous.deviceId,
          expiresAt: Date.now() + token_set.expires_in * 1000,
        });
      } catch (error) {
        this.assertCurrent();
        // A lost refresh response may have rotated its token; fall back to device entry on 401.
        this.tokens = undefined;
        if (!isHttpError(error) || error.status !== 401 || isTerminalCloudAccountCode(error.code))
          throw error;
      }
    }
    const pair = await this.source.getTokens(this.identity.key);
    this.assertCurrent();
    const response = await this.http.request({
      method: 'POST',
      path: '/accounts-portal/v1/enter',
      signal: this.signal,
      redirect: 'error',
      credentials: 'omit',
      headers: { authorization: `Bearer ${pair.accessToken}`, 'content-type': 'application/json' },
      body: {
        id_token: pair.idToken,
        profile: this.identity.profileId,
        device_public_key: this.device.publicKey,
        machine_code: this.device.machineCode,
        platform: this.device.platform,
        client_version: this.version,
        ...(this.distributionChannel && { distribution_channel: this.distributionChannel }),
      },
      maxResponseBytes: 2 * 1024 * 1024,
    });
    this.assertCurrent();
    const entry = z
      .object({ token_set: TokenSetSchema, account: CloudAccountSchema })
      .parse(response.data);
    if (entry.account.account.id !== this.identity.profileId)
      throw new CloudAccessError('unavailable');
    return (this.tokens = {
      ...entry.token_set,
      deviceId: entry.account.device.id,
      expiresAt: Date.now() + entry.token_set.expires_in * 1000,
    });
  }
}
