import {
  directEndpointUrl,
  type DirectEndpoint,
  type RelayEndpoint,
  type RemoteAuthorization,
} from '@cherrystudio/remote-protocol';
import { loggerService } from '@logger';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomUUID } from 'expo-crypto';
import { AppState } from 'react-native';

import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import type { DesktopConnectionRow } from '@/backend/data/db/schemas';
import { desktopConnectionName } from '@/backend/data/services/desktopConnectionName';
import type { RelayGrantProvider } from '@/backend/services/cloud';
import { isRelayAdmissionReason, RelayAdmissionError } from '@/shared/contracts/relayAdmission';
import type { DesktopConnectionFailure } from '@/shared/data/api/schemas/desktopConnections';

import type {
  DesktopConnections,
  DesktopBindingInvalidation,
  DesktopConnectionStore,
  DesktopConnectionTarget,
  DesktopDomain,
  DesktopDomainLease,
  DesktopLeaseState,
  DesktopConnectionIntentStore,
  PersistentDesktopConnection,
} from './connectionPorts';
import { DesktopDiscovery } from './DesktopDiscovery';
import { DesktopEndpointResolver } from './DesktopEndpointResolver';
import { DesktopSession } from './DesktopSession';
import { loadDeviceIdentity } from './deviceIdentity';
import { openDesktopRelayStream } from './relayConnection';
import { DesktopUnreachableError, RemoteFailureError, WebSocketOpeningError } from './remoteErrors';
import { openWebSocketStream } from './remoteSocket';

type LeaseEntry = {
  purpose: 'active' | 'prewarm';
  backgroundRequired: boolean;
  domain: DesktopDomain;
  grantId: string;
  controller: AbortController;
  state: DesktopLeaseState;
  listeners: Set<() => void>;
};
type ConnectionEntry = {
  row: DesktopConnectionRow;
  leases: Set<LeaseEntry>;
  session?: DesktopSession;
  connectionFailures?: DesktopConnectionFailure[];
  pending?: Promise<void>;
  dial?: AbortController;
  idleTimer?: ReturnType<typeof setTimeout>;
  retryTimer?: ReturnType<typeof setTimeout>;
  /** Background demand ends after the desktop stays unreachable this long, until foreground. */
  backgroundLossTimer?: ReturnType<typeof setTimeout>;
  backgroundExpired?: boolean;
  retry: number;
  updates: Promise<void>;
  revoked: Set<string>;
  connectionToken?: string;
  disconnected?: boolean;
  relayAdmissionBlocked?: boolean;
  relayAdmissionFailed?: boolean;
};

class DesktopAuthorizationError extends RemoteFailureError {
  override readonly name = 'DesktopAuthorizationError';
}

const logger = loggerService.withContext('DesktopConnectionManager');
const IDLE_GRACE_MS = 3000;
const SIDEBAR_PREWARM_MS = 8000;
const BACKGROUND_UNREACHABLE_MS = 60_000;
const RELAY_ADMISSION_DISCOVERY_GRACE_MS = 2_000;
const fingerprint = (row: DesktopConnectionRow) =>
  JSON.stringify([row.desktopIdentity, row.deviceId]);
const scopeFor = (row: DesktopConnectionRow, domain: DesktopDomain, grantId: string) =>
  Array.from(
    sha256(new TextEncoder().encode(JSON.stringify([row.id, fingerprint(row), domain, grantId]))),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');

/** One physical channel per desktop; domain leases own demand, never each other's authorization. */
@Injectable('DesktopConnectionManager')
@DependsOn(['DbService'])
@ServicePhase(Phase.Gate)
@AppStatePolicy('continue')
export class DesktopConnectionManager extends BaseService implements DesktopConnections {
  private readonly invalidations = new Set<(event: DesktopBindingInvalidation) => void>();
  subscribeInvalidation(listener: (event: DesktopBindingInvalidation) => void) {
    this.invalidations.add(listener);
    return () => {
      this.invalidations.delete(listener);
    };
  }
  private readonly resolver = new DesktopEndpointResolver();
  private readonly discovery = new DesktopDiscovery((event) => this.resolver.accept(event));
  private store?: DesktopConnectionStore;
  private getRelayGrant?: RelayGrantProvider;
  private stopRelayAccess?: () => void;
  private relayAccessRevision = 0;
  private readonly entries = new Map<string, ConnectionEntry>();
  private readonly work = new Set<Promise<unknown>>();
  private readonly temporary = new Map<DesktopSession, AbortController>();
  private readonly temporaryDials = new Set<AbortController>();
  private stopped = false;
  private foreground = AppState.currentState === 'active';
  private suppressNetworkProbe = false;
  private persistentConnectionsEnabled = false;
  private intents?: DesktopConnectionIntentStore;
  private readonly connectionListeners = new Set<() => void>();

  configure(store: DesktopConnectionStore, intents?: DesktopConnectionIntentStore) {
    this.store = store;
    this.intents = intents;
  }

  configureRelayGrantProvider(
    provider: RelayGrantProvider,
    subscribe: (listener: () => void) => () => void,
  ): void {
    this.getRelayGrant = (audience, rejectedGrant) => {
      // Keep Cloud lazy for direct-only connections, including startup at Phase.Gate.
      this.stopRelayAccess ??= subscribe(() => {
        this.relayAccessRevision++;
        for (const [id, entry] of this.entries) {
          if (entry.relayAdmissionBlocked) this.ensureConnected(id, entry);
          else if (entry.relayAdmissionFailed) entry.dial?.abort();
        }
      });
      return provider(audience, rejectedGrant);
    };
  }

  /** Android's connection notification owns this demand independently of page/task leases. */
  enablePersistentConnections(): void {
    this.persistentConnectionsEnabled = true;
    for (const [id, entry] of this.entries) {
      if (
        !entry.disconnected &&
        [...entry.leases].some(
          (lease) =>
            lease.domain === 'agent' &&
            lease.purpose === 'active' &&
            !lease.controller.signal.aborted,
        )
      ) {
        entry.connectionToken ??= randomUUID();
        this.reconcileVisibility(id, entry);
      }
    }
    this.refreshDiscoveryActivity();
    this.publishConnections();
  }

  getPersistentConnections = (): PersistentDesktopConnection[] =>
    [...this.entries].flatMap(([id, entry]) =>
      entry.connectionToken && !entry.disconnected && !entry.backgroundExpired
        ? [
            {
              id,
              name: desktopConnectionName(entry.row),
              token: entry.connectionToken,
              status: entry.session?.isOpen ? ('connected' as const) : ('connecting' as const),
            },
          ]
        : [],
    );

  subscribeConnections = (listener: () => void): (() => void) => {
    this.connectionListeners.add(listener);
    return () => {
      this.connectionListeners.delete(listener);
    };
  };

  /** Local transport only: never cancels execution or revokes desktop authorization. */
  disconnect(id: string): void {
    this.intents?.setDisconnected(id, true);
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.disconnected = true;
    entry.connectionToken = undefined;
    this.close(entry);
    for (const lease of entry.leases)
      this.update(lease, { status: 'suspended', reason: 'disconnected' });
    this.refreshDiscoveryActivity();
    this.publishConnections();
  }

  /** Platform background interruption: suspends persistent transport without recording user disconnect. */
  suspendPersistent(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.connectionToken = undefined;
    if (!this.foreground) entry.backgroundExpired = true;
    if (this.canConnect(entry)) {
      if (!this.hasDemand(entry)) this.close(entry);
    } else {
      this.close(entry);
      for (const lease of entry.leases) this.update(lease, { status: 'suspended' });
    }
    this.refreshDiscoveryActivity();
    this.publishConnections();
  }

  reconnect(id: string): void {
    this.assertAvailable();
    this.intents?.setDisconnected(id, false);
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.disconnected = false;
    entry.backgroundExpired = false;
    entry.retry = 0;
    if (
      this.persistentConnectionsEnabled &&
      entry.row.grants.some((grant) => grant.domain === 'agent')
    )
      entry.connectionToken ??= randomUUID();
    this.reconcileVisibility(id, entry);
    this.refreshDiscoveryActivity();
    this.publishConnections();
  }

  private publishConnections(): void {
    for (const listener of this.connectionListeners) listener();
  }

  private hasDemand(entry: ConnectionEntry): boolean {
    if (entry.connectionToken) return true;
    for (const lease of entry.leases) {
      if (!lease.controller.signal.aborted) return true;
    }
    return false;
  }
  protected override onInit() {
    // iOS reports `inactive` for Control Center, system alerts and Face ID; only `background` hides the app.
    const onAppState = (state: typeof AppState.currentState) => {
      if (state === 'active' || state === 'background') this.setForeground(state === 'active');
    };
    this.registerAppStateListener(onAppState);
    // Construction precedes database initialization; a foreground transition may happen meanwhile.
    onAppState(AppState.currentState);
    this.registerDisposable(
      this.resolver.subscribe((changed, identity) => {
        for (const [id, entry] of this.entries) {
          if (entry.session?.isOpen) {
            if (changed && !this.suppressNetworkProbe && this.canConnect(entry)) {
              entry.retry = 0;
              void entry.session.probe?.();
            }
            continue;
          }
          if (changed) {
            entry.retry = 0;
            entry.dial?.abort();
            void entry.pending
              ?.finally(() => this.ensureConnected(id, entry))
              .catch(() => undefined);
          }
          if (!entry.pending) {
            const matchesService = identity !== undefined && identity === entry.row.desktopIdentity;
            if (changed || matchesService) this.ensureConnected(id, entry);
          }
        }
      }),
    );
  }
  private track<T>(promise: Promise<T>): Promise<T> {
    this.work.add(promise);
    void promise.finally(() => this.work.delete(promise)).catch(() => undefined);
    return promise;
  }
  private assertAvailable() {
    if (this.stopped || !this.store)
      throw new DOMException('Connection manager stopped', 'AbortError');
  }
  async prewarmAgent(id: string, signal: AbortSignal): Promise<DesktopDomainLease | undefined> {
    if (
      !this.foreground ||
      signal.aborted ||
      this.intents?.isDisconnected(id) ||
      this.entries.get(id)?.disconnected
    )
      return;
    // The normal Agent consumer adopts the same dial or authenticated channel. A speculative
    // lease never starts command recovery, requests background time, or publishes a notification.
    const budget = AbortSignal.any([signal, AbortSignal.timeout(SIDEBAR_PREWARM_MS)]);
    return this.retainDomain(id, 'agent', budget, 'prewarm');
  }

  retain(id: string, domain: DesktopDomain, signal: AbortSignal): Promise<DesktopDomainLease> {
    return this.retainDomain(id, domain, signal, 'active');
  }

  private async retainDomain(
    id: string,
    domain: DesktopDomain,
    signal: AbortSignal,
    purpose: LeaseEntry['purpose'],
  ): Promise<DesktopDomainLease> {
    this.assertAvailable();
    signal.throwIfAborted();
    const row = await this.store!.getRow(id);
    this.assertAvailable();
    signal.throwIfAborted();
    if (row.status === 'needs-repair')
      throw new RemoteFailureError({ reason: 'UNAUTHENTICATED', message: 'Pairing needs repair' });
    const grant = row.grants.find((grant) => grant.domain === domain);
    if (!grant)
      throw new RemoteFailureError({ reason: 'FORBIDDEN', message: 'Domain not granted' });
    let entry = this.entries.get(id);
    if (entry && fingerprint(entry.row) !== fingerprint(row)) {
      this.invalidate(id, 'replaced');
      entry = undefined;
    }
    if (!entry) {
      entry = {
        row,
        leases: new Set(),
        retry: 0,
        updates: Promise.resolve(),
        revoked: new Set(),
        disconnected: this.intents?.isDisconnected(id) ?? false,
      };
      this.entries.set(id, entry);
    }
    // A newly granted domain must authenticate before it can use the existing channel.
    if (JSON.stringify(entry.row.grants) !== JSON.stringify(row.grants)) {
      for (const existing of entry.leases)
        if (
          !row.grants.some(
            (item) => item.domain === existing.domain && item.grantId === existing.grantId,
          )
        )
          this.retire(existing, 'not-authorized');
      entry.row = row;
      this.close(entry);
    }
    if (entry.revoked.has(`${domain}:${grant.grantId}`))
      throw new RemoteFailureError({ reason: 'GRANT_REVOKED', message: 'Domain grant revoked' });
    const retained = entry;
    clearTimeout(entry.idleTimer);
    if (
      purpose === 'active' &&
      domain === 'agent' &&
      this.persistentConnectionsEnabled &&
      !entry.disconnected
    )
      entry.connectionToken ??= randomUUID();
    const lease: LeaseEntry = {
      purpose,
      backgroundRequired: false,
      domain,
      grantId: grant.grantId,
      controller: new AbortController(),
      listeners: new Set(),
      state: {
        status: entry.disconnected
          ? 'suspended'
          : this.foreground
            ? entry.session?.isOpen
              ? 'ready'
              : 'connecting'
            : 'suspended',
        ...(entry.disconnected ? { reason: 'disconnected' as const } : {}),
      },
    };
    entry.leases.add(lease);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      signal.removeEventListener('abort', release);
      retained.leases.delete(lease);
      this.reconcileVisibility(id, retained);
      this.retire(lease, 'stopped');
      if (!this.hasDemand(retained)) {
        if (!retained.session?.isOpen) retained.dial?.abort();
        this.refreshDiscoveryActivity();
        clearTimeout(retained.retryTimer);
        retained.idleTimer = setTimeout(() => {
          if (!this.hasDemand(retained) && this.entries.get(id) === retained) {
            this.entries.delete(id);
            this.close(retained);
            this.refreshDiscoveryActivity();
            this.publishConnections();
          }
        }, IDLE_GRACE_MS);
      }
    };
    signal.addEventListener('abort', release, { once: true });
    if (signal.aborted) release();
    this.refreshDiscoveryActivity();
    this.ensureConnected(id, retained);
    this.publishConnections();
    return {
      connectionId: id,
      grantId: grant.grantId,
      scope: scopeFor(row, domain, grant.grantId),
      signal: lease.controller.signal,
      getSnapshot: () => lease.state,
      subscribe: (listener) => {
        lease.listeners.add(listener);
        return () => {
          lease.listeners.delete(listener);
        };
      },
      ready: (caller) => {
        caller.throwIfAborted();
        const state = lease.state;
        if (state.status === 'retired') return Promise.reject(this.retiredError(state.reason));
        if (state.status === 'suspended' || state.status === 'offline')
          return Promise.reject(
            new DesktopUnreachableError(
              [state.status],
              state.reason === 'no-location' ||
                state.reason === 'discovery-unavailable' ||
                state.reason === 'unsupported-version' ||
                isRelayAdmissionReason(state.reason)
                ? state.reason
                : 'unreachable',
              retained.connectionFailures,
            ),
          );
        if (retained.session?.isOpen && state.status === 'ready')
          return Promise.resolve(retained.session);
        return new Promise((resolve, reject) => {
          const cleanup = () => {
            lease.listeners.delete(check);
            caller.removeEventListener('abort', abort);
          };
          const abort = () => {
            cleanup();
            reject(caller.reason);
          };
          const check = () => {
            if (lease.state.status === 'connecting') return;
            cleanup();
            if (lease.state.status === 'ready' && retained.session?.isOpen)
              resolve(retained.session);
            else
              reject(
                lease.state.status === 'retired'
                  ? this.retiredError(lease.state.reason)
                  : new DesktopUnreachableError(
                      [lease.state.status],
                      lease.state.reason === 'no-location' ||
                        lease.state.reason === 'discovery-unavailable' ||
                        lease.state.reason === 'unsupported-version' ||
                        isRelayAdmissionReason(lease.state.reason)
                        ? lease.state.reason
                        : 'unreachable',
                      retained.connectionFailures,
                    ),
              );
          };
          lease.listeners.add(check);
          caller.addEventListener('abort', abort, { once: true });
          if (caller.aborted) abort();
          else check();
        });
      },
      setBackgroundRequired: (required) => {
        if (released || lease.backgroundRequired === required) return;
        lease.backgroundRequired = required;
        this.reconcileVisibility(id, retained);
        this.refreshDiscoveryActivity();
      },
      release,
    };
  }
  /** Pairing channels are also registered with app lifetime, including a dial still in flight. */
  connectTemporary(target: DesktopConnectionTarget, signal: AbortSignal): Promise<DesktopSession> {
    return this.openTemporary(
      target.endpoints,
      target.desktopIdentity,
      signal,
      undefined,
      target.relay,
    );
  }

  /** Checks only the requested route, without reusing or replacing a retained channel. */
  async testEndpoint(id: string, endpoint: DirectEndpoint, signal: AbortSignal): Promise<void> {
    this.assertAvailable();
    const row = await this.store!.getRow(id);
    signal.throwIfAborted();
    if (row.status === 'needs-repair')
      throw new RemoteFailureError({ reason: 'UNAUTHENTICATED', message: 'Pairing needs repair' });
    const session = await this.openTemporary([endpoint], row.desktopIdentity, signal, row.deviceId);
    try {
      const latest = await this.store!.getRow(id);
      signal.throwIfAborted();
      if (!session.isOpen) throw new DesktopUnreachableError(['closed']);
      if (fingerprint(latest) !== fingerprint(row) || latest.status !== 'paired')
        throw new DOMException('Pairing replaced', 'AbortError');
    } finally {
      session.close();
    }
  }

  async syncEndpoints(row: DesktopConnectionRow, session: DesktopSession, signal: AbortSignal) {
    if (session.connectionEndpointsVersion !== 1) return;
    const syncSignal = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
    try {
      const authorization =
        session.currentAuthorization ?? (await session.authenticate(row.deviceId, syncSignal));
      const grant = row.grants.find((candidate) =>
        authorization.grants.some(
          (current) => current.domain === candidate.domain && current.grantId === candidate.grantId,
        ),
      );
      if (!grant) return;
      const snapshot = await session.request(
        'connection.endpoints',
        { domain: grant.domain },
        syncSignal,
      );
      if (snapshot.desktopIdentity !== row.desktopIdentity)
        throw new Error('Desktop identity changed while syncing addresses');
      const learnedEndpoints = await this.store!.updateLearnedEndpoints(
        row.id,
        snapshot.endpoints,
        row,
        syncSignal,
        snapshot.relay,
      );
      const entry = this.entries.get(row.id);
      if (entry && fingerprint(entry.row) === fingerprint(row))
        entry.row = {
          ...entry.row,
          learnedEndpoints,
          ...(snapshot.relay !== undefined ? { relay: snapshot.relay } : {}),
        };
    } catch (error) {
      if (!signal.aborted) {
        logger.warn('Could not sync desktop addresses', {
          operation: 'desktop.sync_endpoints',
          error,
        });
      }
    }
  }

  async verifyEndpoint(row: DesktopConnectionRow, endpoint: DirectEndpoint, signal: AbortSignal) {
    const session = await this.openTemporary([endpoint], row.desktopIdentity, signal, row.deviceId);
    try {
      const grant = row.grants.find((candidate) =>
        session.currentAuthorization?.grants.some(
          (current) => current.domain === candidate.domain && current.grantId === candidate.grantId,
        ),
      );
      if (!grant)
        throw new RemoteFailureError({
          reason: 'GRANT_REVOKED',
          message: 'No approved capability',
        });
      const snapshot = await session.request(
        'connection.endpoints',
        { domain: grant.domain },
        signal,
      );
      if (snapshot.desktopIdentity !== row.desktopIdentity)
        throw new RemoteFailureError({
          reason: 'UNAUTHENTICATED',
          message: 'Desktop identity changed',
        });
    } finally {
      session.close();
    }
  }

  private async openTemporary(
    endpoints: DirectEndpoint[],
    desktopIdentity: string,
    signal: AbortSignal,
    deviceId?: string,
    relay?: RelayEndpoint | null,
  ): Promise<DesktopSession> {
    this.assertAvailable();
    if (!this.foreground) throw new DesktopUnreachableError(['suspended']);
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    this.temporaryDials.add(controller);
    let session: DesktopSession | undefined;
    try {
      this.refreshDiscoveryActivity();
      session = await this.track(
        this.connectCandidates(
          () => endpoints,
          desktopIdentity,
          controller.signal,
          deviceId,
          undefined,
          relay,
        ),
      );
      controller.signal.throwIfAborted();
      const connected = session;
      this.temporary.set(connected, controller);
      this.track(session.done)
        .finally(() => {
          this.temporary.delete(connected);
          signal.removeEventListener('abort', abort);
        })
        .catch(() => undefined);
      controller.signal.addEventListener('abort', () => connected.close(), { once: true });
      return session;
    } catch (error) {
      session?.close();
      signal.removeEventListener('abort', abort);
      throw error;
    } finally {
      this.temporaryDials.delete(controller);
      this.refreshDiscoveryActivity();
    }
  }
  /** A completed or removed pairing starts over: an earlier local disconnect no longer applies. */
  forgetDisconnect(id: string): void {
    this.intents?.setDisconnected(id, false);
  }

  invalidate(id: string, reason: 'replaced' | 'removed' = 'replaced') {
    for (const listener of this.invalidations) listener({ connectionId: id });
    this.resolver.forget(id);
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    for (const lease of entry.leases) this.retire(lease, reason);
    this.close(entry);
    this.refreshDiscoveryActivity();
    this.publishConnections();
  }
  async revoke(id: string, domain: DesktopDomain, grantId: string) {
    this.assertAvailable();
    for (const listener of this.invalidations) listener({ connectionId: id, domain, grantId });
    const entry = this.entries.get(id);
    if (
      !entry ||
      !entry.row.grants.some((grant) => grant.domain === domain && grant.grantId === grantId)
    )
      return;
    entry.revoked.add(`${domain}:${grantId}`);
    if (domain === 'agent') entry.connectionToken = undefined;
    // Retire before awaiting storage: old event reducers can no longer commit.
    for (const lease of entry.leases)
      if (lease.domain === domain && lease.grantId === grantId)
        this.retire(lease, 'not-authorized');
    this.refreshDiscoveryActivity();
    if (!this.hasDemand(entry)) this.close(entry);
    this.publishConnections();
    await this.updateAuthorization(entry, async () => {
      if (this.entries.get(id) !== entry) return;
      const expected = entry.row;
      const grants = expected.grants.filter(
        (grant) => !(grant.domain === domain && grant.grantId === grantId),
      );
      await this.store!.updateStatus(
        id,
        { grants, status: 'paired' },
        new AbortController().signal,
        expected,
      );
      if (this.entries.get(id) === entry) entry.row = { ...entry.row, grants };
    });
  }
  private updateAuthorization(entry: ConnectionEntry, update: () => Promise<void>) {
    const pending = entry.updates.then(update);
    entry.updates = pending.catch(() => undefined);
    return this.track(pending);
  }

  private setForeground(foreground: boolean) {
    const returning = foreground && !this.foreground;
    this.foreground = foreground;
    if (!foreground) {
      this.suppressNetworkProbe = true;
      try {
        this.resolver.accept({ type: 'network' });
      } finally {
        this.suppressNetworkProbe = false;
      }
    }
    this.refreshDiscoveryActivity();
    if (!foreground) {
      for (const controller of this.temporaryDials) controller.abort();
      for (const [session, controller] of this.temporary) {
        controller.abort();
        session.close();
      }
    }
    for (const [id, entry] of this.entries) {
      if (foreground) {
        entry.backgroundExpired = false;
        if (
          this.persistentConnectionsEnabled &&
          !entry.disconnected &&
          [...entry.leases].some(
            (lease) =>
              lease.domain === 'agent' &&
              lease.purpose === 'active' &&
              !lease.controller.signal.aborted,
          )
        )
          entry.connectionToken ??= randomUUID();
      }
      // Hidden redials must not delay the first foreground retry.
      if (returning) {
        entry.retry = 0;
        if (entry.session?.isOpen) {
          void entry.session.probe?.();
          void entry.session.refreshIfNeeded?.();
        }
      }
      this.reconcileVisibility(id, entry);
    }
  }
  private canConnect(entry: ConnectionEntry): boolean {
    return (
      !entry.disconnected &&
      (this.foreground ||
        (!entry.backgroundExpired &&
          (Boolean(entry.connectionToken) ||
            [...entry.leases].some(
              (lease) => lease.backgroundRequired && !lease.controller.signal.aborted,
            ))))
    );
  }

  /** Hidden reconnect attempts against an unreachable desktop only drain the battery. */
  private watchBackgroundLoss(id: string, entry: ConnectionEntry): void {
    if (this.foreground || entry.session?.isOpen || !this.canConnect(entry)) {
      clearTimeout(entry.backgroundLossTimer);
      entry.backgroundLossTimer = undefined;
      return;
    }
    entry.backgroundLossTimer ??= setTimeout(() => {
      entry.backgroundLossTimer = undefined;
      if (this.foreground || entry.session?.isOpen || this.entries.get(id) !== entry) return;
      entry.backgroundExpired = true;
      this.reconcileVisibility(id, entry);
      this.refreshDiscoveryActivity();
      this.publishConnections();
    }, BACKGROUND_UNREACHABLE_MS);
  }

  private reconcileVisibility(id: string, entry: ConnectionEntry): void {
    this.watchBackgroundLoss(id, entry);
    if (!this.canConnect(entry)) {
      this.close(entry);
      for (const lease of entry.leases)
        this.update(lease, {
          status: 'suspended',
          ...(entry.disconnected ? { reason: 'disconnected' as const } : {}),
        });
    } else if (entry.session?.isOpen) {
      // Leases acquired in the background missed the existing session's ready transition.
      const sessionGrants = entry.session.currentAuthorization?.grants;
      for (const lease of entry.leases) {
        if (lease.controller.signal.aborted || lease.state.status !== 'suspended') continue;
        const authorized =
          !entry.revoked.has(`${lease.domain}:${lease.grantId}`) &&
          entry.row.grants.some(
            (grant) => grant.domain === lease.domain && grant.grantId === lease.grantId,
          ) &&
          (sessionGrants?.some(
            (grant) => grant.domain === lease.domain && grant.grantId === lease.grantId,
          ) ??
            false);
        if (authorized) this.update(lease, { status: 'ready' });
        else this.retire(lease, 'not-authorized');
      }
    } else {
      this.ensureConnected(id, entry);
    }
    this.publishConnections();
  }

  private ensureConnected(id: string, entry: ConnectionEntry) {
    if (
      this.stopped ||
      !this.canConnect(entry) ||
      entry.pending ||
      entry.session?.isOpen ||
      this.entries.get(id) !== entry ||
      !this.hasDemand(entry)
    )
      return;
    clearTimeout(entry.retryTimer);
    const controller = new AbortController();
    entry.dial = controller;
    entry.relayAdmissionBlocked = false;
    entry.relayAdmissionFailed = false;
    const relayAccessRevision = this.relayAccessRevision;
    for (const lease of entry.leases) {
      const retainedReason =
        lease.state.reason &&
        lease.state.reason !== 'disconnected' &&
        !isRelayAdmissionReason(lease.state.reason)
          ? lease.state.reason
          : undefined;
      this.update(lease, {
        status: 'connecting',
        ...(retainedReason ? { reason: retainedReason } : {}),
      });
    }
    const promise = this.track(
      Promise.resolve().then(async () => {
        let session: DesktopSession | undefined;
        let retry = true;
        try {
          const latest = await this.store!.getRow(id);
          controller.signal.throwIfAborted();
          if (fingerprint(latest) !== fingerprint(entry.row)) {
            this.invalidate(id);
            throw new DOMException('Pairing replaced', 'AbortError');
          }
          entry.row = {
            ...entry.row,
            configuredEndpoints: latest.configuredEndpoints,
            learnedEndpoints: latest.learnedEndpoints,
            relay: latest.relay,
          };
          this.refreshDiscoveryActivity();
          const stopBrowsing = this.discovery.browse();
          try {
            session = await this.connectCandidates(
              () =>
                this.resolver.candidates(id, entry.row.desktopIdentity, [
                  ...entry.row.configuredEndpoints,
                  ...entry.row.learnedEndpoints,
                ]),
              entry.row.desktopIdentity,
              controller.signal,
              entry.row.deviceId,
              id,
              entry.row.relay,
              () => {
                entry.relayAdmissionFailed = true;
              },
            );
          } finally {
            stopBrowsing();
          }
          const authorization = session.currentAuthorization!;
          controller.signal.throwIfAborted();
          if (this.entries.get(id) !== entry) throw new DOMException('Replaced', 'AbortError');
          await this.updateAuthorization(entry, () =>
            this.installAuthorization(id, entry, authorization, controller.signal),
          );
          controller.signal.throwIfAborted();
          entry.session = session;
          entry.connectionFailures = undefined;
          entry.retry = 0;
          session.onAuthorization((next) => {
            this.updateAuthorization(entry, () =>
              this.installAuthorization(id, entry, next, controller.signal, true),
            ).catch(() => session?.close());
          });
          for (const lease of entry.leases) this.update(lease, { status: 'ready' });
          this.publishConnections();
          this.watchBackgroundLoss(id, entry);
          const connected = session;
          void this.track(this.syncEndpoints(entry.row, connected, controller.signal));
          this.track(connected.done)
            .finally(() => {
              controller.abort();
              if (entry.session !== connected) return;
              entry.session = undefined;
              for (const lease of entry.leases)
                this.update(lease, { status: this.canConnect(entry) ? 'offline' : 'suspended' });
              this.watchBackgroundLoss(id, entry);
              this.scheduleReconnect(id, entry);
              this.publishConnections();
            })
            .catch(() => undefined);
        } catch (error) {
          session?.close();
          if (!controller.signal.aborted && this.entries.get(id) === entry) {
            if (error instanceof DesktopAuthorizationError) {
              logger.warn('Desktop connection needs repair', error, {
                operation: 'desktop.connect',
                reasonCode: 'needs-repair',
              });
              entry.connectionToken = undefined;
              for (const listener of this.invalidations) listener({ connectionId: id });
              for (const lease of entry.leases) this.retire(lease, 'needs-repair');
              this.refreshDiscoveryActivity();
              await this.store!.updateStatus(
                id,
                { status: 'needs-repair' },
                controller.signal,
                entry.row,
              );
            } else {
              entry.connectionFailures =
                error instanceof DesktopUnreachableError ? error.connectionFailures : undefined;
              const reason =
                error instanceof DesktopUnreachableError || error instanceof RelayAdmissionError
                  ? error.reason
                  : 'unreachable';
              entry.relayAdmissionBlocked = error instanceof RelayAdmissionError;
              retry = !(error instanceof RelayAdmissionError) || error.retryable;
              logger.warn('Desktop connection unavailable', error as Error, {
                operation: 'desktop.connect',
                reasonCode: reason,
                retryAttempt: entry.retry,
              });
              for (const lease of entry.leases)
                this.update(lease, {
                  status: this.canConnect(entry) ? 'offline' : 'suspended',
                  reason,
                });
            }
          }
        } finally {
          if (entry.pending === promise) entry.pending = undefined;
          const hadRelayAdmissionFailure = entry.relayAdmissionFailed;
          entry.relayAdmissionFailed = false;
          // A sign-in may finish while this round is still waiting for LAN discovery.
          if (
            (entry.relayAdmissionBlocked || hadRelayAdmissionFailure) &&
            relayAccessRevision !== this.relayAccessRevision
          )
            this.ensureConnected(id, entry);
          else if (retry) this.scheduleReconnect(id, entry);
          this.publishConnections();
        }
      }),
    );
    entry.pending = promise;
    void promise.catch(() => undefined);
  }
  private async installAuthorization(
    id: string,
    entry: ConnectionEntry,
    authorization: RemoteAuthorization,
    signal: AbortSignal,
    isRefresh = false,
  ) {
    signal.throwIfAborted();
    if (this.entries.get(id) !== entry) return;
    const grants = authorization.grants.filter(
      (grant) => !entry.revoked.has(`${grant.domain}:${grant.grantId}`),
    );
    if (!grants.some((grant) => grant.domain === 'agent')) entry.connectionToken = undefined;
    for (const previous of entry.row.grants)
      if (
        !grants.some(
          (grant) => grant.domain === previous.domain && grant.grantId === previous.grantId,
        )
      )
        for (const listener of this.invalidations)
          listener({ connectionId: id, domain: previous.domain, grantId: previous.grantId });
    for (const lease of entry.leases) {
      if (!grants.some((grant) => grant.domain === lease.domain && grant.grantId === lease.grantId))
        this.retire(lease, 'not-authorized');
    }
    this.refreshDiscoveryActivity();
    const unchanged =
      isRefresh &&
      entry.row.status === 'paired' &&
      JSON.stringify(entry.row.grants) === JSON.stringify(grants);
    if (!unchanged) {
      await this.store!.updateStatus(id, { grants, status: 'paired' }, signal, entry.row);
      signal.throwIfAborted();
      if (this.entries.get(id) === entry) {
        entry.row = { ...entry.row, grants };
        for (const lease of entry.leases) {
          if (
            !grants.some(
              (grant) => grant.domain === lease.domain && grant.grantId === lease.grantId,
            )
          )
            this.retire(lease, 'not-authorized');
        }
      }
    }
    if (!this.hasDemand(entry)) this.close(entry);
  }
  private scheduleReconnect(id: string, entry: ConnectionEntry) {
    if (
      this.stopped ||
      !this.canConnect(entry) ||
      entry.session?.isOpen ||
      entry.pending ||
      this.entries.get(id) !== entry ||
      !this.hasDemand(entry)
    )
      return;
    clearTimeout(entry.retryTimer);
    if (
      !entry.row.relay &&
      !this.resolver.discoveryAvailable &&
      !this.resolver.candidates(id, entry.row.desktopIdentity, [
        ...entry.row.configuredEndpoints,
        ...entry.row.learnedEndpoints,
      ]).length
    )
      return;
    entry.retryTimer = setTimeout(
      () => this.ensureConnected(id, entry),
      Math.min(20_000, 1000 * 2 ** Math.min(entry.retry++, 5)) * (0.8 + Math.random() * 0.2), // NOSONAR retry jitter, not security sensitive
    );
  }
  private retiredError(reason: DesktopLeaseState['reason']) {
    if (reason === 'stopped' || reason === 'removed' || reason === 'replaced')
      return new DOMException('Lease retired', 'AbortError');
    return new RemoteFailureError({
      reason: reason === 'needs-repair' ? 'UNAUTHENTICATED' : 'GRANT_REVOKED',
      message: 'Lease retired',
    });
  }
  private update(lease: LeaseEntry, state: DesktopLeaseState) {
    if (
      lease.controller.signal.aborted ||
      (lease.state.status === state.status && lease.state.reason === state.reason)
    )
      return;
    lease.state = state;
    for (const listener of lease.listeners) listener();
  }
  private retire(lease: LeaseEntry, reason: DesktopLeaseState['reason']) {
    this.update(lease, { status: 'retired', reason });
    lease.controller.abort(new DOMException('Lease retired', 'AbortError'));
  }
  private close(entry: ConnectionEntry) {
    clearTimeout(entry.retryTimer);
    clearTimeout(entry.idleTimer);
    clearTimeout(entry.backgroundLossTimer);
    entry.backgroundLossTimer = undefined;
    entry.dial?.abort();
    entry.session?.close();
    entry.session = undefined;
    entry.connectionFailures = undefined;
  }
  seedLocation(id: string, desktopIdentity: string, endpoints: DirectEndpoint[]) {
    this.resolver.seed(id, desktopIdentity, endpoints);
    const entry = this.entries.get(id);
    if (entry) this.ensureConnected(id, entry);
  }

  async refreshName(id: string): Promise<void> {
    const row = await this.store!.getRow(id);
    const entry = this.entries.get(id);
    if (!entry || fingerprint(entry.row) !== fingerprint(row)) return;
    entry.row = { ...entry.row, name: row.name, alias: row.alias };
    this.publishConnections();
  }

  async refreshEndpoints(id: string) {
    const row = await this.store!.getRow(id);
    const entry = this.entries.get(id);
    if (!entry || fingerprint(entry.row) !== fingerprint(row)) return;
    entry.row = { ...entry.row, configuredEndpoints: row.configuredEndpoints };
    if (!entry.session?.isOpen) {
      entry.dial?.abort();
      await entry.pending;
      this.ensureConnected(id, entry);
    }
  }

  private refreshDiscoveryActivity() {
    this.discovery.setActive(!this.stopped && this.hasDiscoveryDemand());
  }

  private hasDiscoveryDemand(): boolean {
    if (this.temporaryDials.size > 0) return true;
    for (const entry of this.entries.values()) {
      if (this.hasDemand(entry) && this.canConnect(entry)) return true;
    }
    return false;
  }

  private async connectCandidates(
    candidates: () => DirectEndpoint[],
    desktopIdentity: string,
    signal: AbortSignal,
    deviceId?: string,
    id?: string,
    relay?: RelayEndpoint | null,
    onRelayAdmissionError?: () => void,
  ): Promise<DesktopSession> {
    const identity = await loadDeviceIdentity();
    signal.throwIfAborted();
    const round = new AbortController();
    const cancel = () => round.abort(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    const roundMs = 15_000;
    const roundEndsAt = Date.now() + roundMs;
    const deadline = setTimeout(
      () => round.abort(new Error('Connection round timed out')),
      roundMs,
    );
    let admissionWaitEndsAt: number | undefined;
    const directDeadline = Date.now() + 5000;
    let relayAttempted = false;
    let relayAdmissionError: RelayAdmissionError | undefined;
    const attempted = new Set<string>();
    const failures: string[] = [];
    const connectionFailures: DesktopConnectionFailure[] = [];
    let incompatible = false;
    try {
      for (;;) {
        round.signal.throwIfAborted();
        const endpoint =
          attempted.size < 32 && (!relay || relayAttempted || Date.now() < directDeadline)
            ? candidates().find((endpoint) => !attempted.has(directEndpointUrl(endpoint)))
            : undefined;
        const useRelay = !endpoint && relay && !relayAttempted ? relay : undefined;
        if (useRelay) relayAttempted = true;
        if (!endpoint && !useRelay) {
          if (attempted.size >= 32 || !id || !this.resolver.discoveryAvailable)
            throw new DesktopUnreachableError(failures);
          const waitRemainingMs =
            admissionWaitEndsAt === undefined ? undefined : admissionWaitEndsAt - Date.now();
          if (waitRemainingMs !== undefined && waitRemainingMs <= 0)
            throw relayAdmissionError ?? new DesktopUnreachableError(failures);
          await new Promise<void>((resolve, reject) => {
            let waitTimer: ReturnType<typeof setTimeout> | undefined;
            const cleanup = () => {
              clearTimeout(waitTimer);
              unsubscribe();
              round.signal.removeEventListener('abort', abort);
            };
            const unsubscribe = this.resolver.subscribe(() => {
              cleanup();
              resolve();
            });
            const abort = () => {
              cleanup();
              reject(round.signal.reason);
            };
            if (waitRemainingMs !== undefined) {
              waitTimer = setTimeout(() => {
                cleanup();
                reject(relayAdmissionError ?? new DesktopUnreachableError(failures));
              }, waitRemainingMs);
            }
            round.signal.addEventListener('abort', abort, { once: true });
            if (round.signal.aborted) abort();
          });
          continue;
        }
        const url = endpoint ? directEndpointUrl(endpoint) : useRelay!.origin;
        if (endpoint) attempted.add(url);
        const attempt = new AbortController();
        const abort = () => attempt.abort(round.signal.reason);
        round.signal.addEventListener('abort', abort, { once: true });
        let session: DesktopSession | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let stream: Awaited<ReturnType<typeof openWebSocketStream>> | undefined;
        let success = false;
        const dispose = () => {
          session?.close();
          stream?.abort(new Error('Connection attempt cancelled'));
        };
        attempt.signal.addEventListener('abort', dispose, { once: true });
        try {
          if (relay && endpoint && !relayAttempted)
            timer = setTimeout(
              () => attempt.abort(new Error('Direct connection phase timed out')),
              Math.max(1, directDeadline - Date.now()),
            );
          stream = useRelay
            ? await openDesktopRelayStream(useRelay, attempt.signal, this.getRelayGrant)
            : await openWebSocketStream(url, attempt.signal);
          attempt.signal.throwIfAborted();
          clearTimeout(timer);
          timer = setTimeout(
            () => attempt.abort(new Error('Desktop handshake timed out')),
            relay && endpoint && !relayAttempted
              ? Math.max(1, Math.min(6000, directDeadline - Date.now()))
              : 6000,
          );
          session = await DesktopSession.connect({
            stream,
            address: endpoint?.host ?? useRelay!.origin,
            desktopIdentity,
            identity,
            signal: attempt.signal,
          });
          if (deviceId) {
            try {
              await session.authenticate(deviceId, attempt.signal);
            } catch (error) {
              attempt.signal.throwIfAborted();
              if (error instanceof RemoteFailureError && error.reason === 'UNAUTHENTICATED')
                throw new DesktopAuthorizationError(error.failure);
              throw error;
            }
          }
          attempt.signal.throwIfAborted();
          clearTimeout(timer);
          if (useRelay && deviceId && session.connectionP2PVersion === 1) {
            const { preferP2p } = await import('./p2pConnection');
            session = await preferP2p(
              session,
              desktopIdentity,
              deviceId,
              identity,
              roundEndsAt - Date.now(),
              attempt.signal,
            );
            attempt.signal.throwIfAborted();
          }
          if (id && endpoint) this.resolver.succeeded(id, endpoint);
          success = true;
          return session;
        } catch (error) {
          if (error instanceof DesktopAuthorizationError) throw error;
          if (error instanceof RelayAdmissionError) {
            relayAdmissionError = error;
            onRelayAdmissionError?.();
            if (!error.retryable && admissionWaitEndsAt === undefined) {
              admissionWaitEndsAt = Date.now() + RELAY_ADMISSION_DISCOVERY_GRACE_MS;
            }
          }
          if (!round.signal.aborted) {
            if (id && endpoint) this.resolver.failed(id, endpoint);
            logger.debug('Desktop endpoint failed', {
              transport: endpoint ? 'direct' : 'relay',
              host: endpoint?.host,
              port: endpoint?.port,
              security: endpoint?.security,
              reason:
                error instanceof RemoteFailureError || error instanceof RelayAdmissionError
                  ? error.reason
                  : error instanceof Error
                    ? error.name
                    : 'unknown',
            });
          }
          if (error instanceof RemoteFailureError && error.reason === 'UPGRADE_REQUIRED')
            incompatible = true;
          if (error instanceof WebSocketOpeningError) connectionFailures.push(error.failure);
          failures.push(error instanceof Error ? error.name : 'Connection failed');
        } finally {
          clearTimeout(timer);
          round.signal.removeEventListener('abort', abort);
          attempt.signal.removeEventListener('abort', dispose);
          if (!success) {
            session?.close();
            stream?.abort(new Error('Connection attempt failed'));
          }
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof DesktopAuthorizationError) throw error;
      if (relayAdmissionError) throw relayAdmissionError;
      throw new DesktopUnreachableError(
        failures,
        incompatible
          ? 'unsupported-version'
          : failures.length
            ? 'unreachable'
            : this.resolver.discoveryAvailable
              ? 'no-location'
              : 'discovery-unavailable',
        connectionFailures,
      );
    } finally {
      clearTimeout(deadline);
      signal.removeEventListener('abort', cancel);
    }
  }
  protected override async onStop() {
    this.stopped = true;
    this.stopRelayAccess?.();
    this.stopRelayAccess = undefined;
    this.discovery.setActive(false);
    for (const id of this.entries.keys()) this.invalidate(id);
    for (const controller of this.temporaryDials) controller.abort();
    for (const [session, controller] of this.temporary) {
      controller.abort();
      session.close();
    }
    while (this.work.size) await Promise.allSettled([...this.work]);
  }
}
