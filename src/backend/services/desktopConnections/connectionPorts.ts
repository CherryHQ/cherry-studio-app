import type { DirectEndpoint, RelayEndpoint } from '@cherrystudio/remote-protocol';

import type { DesktopConnectionService } from '@/backend/data/services/DesktopConnectionService';
import type { RelayAdmissionReason } from '@/shared/contracts/relayAdmission';

import type { DesktopSession } from './DesktopSession';

export type DesktopDomain = 'agent' | 'configuration';
export type DesktopLeaseState = {
  status: 'connecting' | 'ready' | 'offline' | 'suspended' | 'retired';
  reason?:
    | 'not-authorized'
    | 'needs-repair'
    | 'replaced'
    | 'removed'
    | 'stopped'
    | 'disconnected'
    | 'no-location'
    | 'discovery-unavailable'
    | 'unreachable'
    | 'unsupported-version'
    | RelayAdmissionReason;
};
/** Backend-only domain ownership; frontend modules receive credential-free projections. */
export interface DesktopDomainLease {
  readonly connectionId: string;
  readonly grantId: string;
  readonly scope: string;
  readonly signal: AbortSignal;
  getSnapshot(): DesktopLeaseState;
  subscribe(listener: () => void): () => void;
  ready(signal: AbortSignal): Promise<DesktopSession>;
  /** Keeps this admitted domain connected while a user-started execution is unfinished. */
  setBackgroundRequired?(required: boolean): void;
  release(): void;
}
export type DesktopConnectionStore = Pick<
  DesktopConnectionService,
  'getRow' | 'updateStatus' | 'updateLearnedEndpoints'
>;
/** User disconnect survives process replacement, without changing pairing or grants. */
export type DesktopConnectionIntentStore = {
  isDisconnected(id: string): boolean;
  setDisconnected(id: string, disconnected: boolean): void;
};
export type PersistentDesktopConnection = {
  id: string;
  name: string;
  token: string;
  status: 'connected' | 'connecting';
};
export type DesktopConnectionTarget = {
  desktopIdentity: string;
  endpoints: DirectEndpoint[];
  relay?: RelayEndpoint | null;
};
export type DesktopBindingInvalidation = {
  connectionId: string;
  domain?: DesktopDomain;
  grantId?: string;
};
export interface DesktopConnections {
  prewarmAgent(id: string, signal: AbortSignal): Promise<DesktopDomainLease | undefined>;
  subscribeInvalidation(listener: (event: DesktopBindingInvalidation) => void): () => void;
  retain(id: string, domain: DesktopDomain, signal: AbortSignal): Promise<DesktopDomainLease>;
  revoke(id: string, domain: DesktopDomain, grantId: string): Promise<void>;
}
