const relayAdmissionReasons = [
  'relay-sign-in-required',
  'relay-entitlement-required',
  'relay-region-mismatch',
  'relay-unavailable',
] as const;

export type RelayAdmissionReason = (typeof relayAdmissionReasons)[number];

export function isRelayAdmissionReason(reason: unknown): reason is RelayAdmissionReason {
  return relayAdmissionReasons.some((value) => value === reason);
}

export class RelayAdmissionError extends Error {
  constructor(
    readonly reason: RelayAdmissionReason,
    readonly retryable = false,
  ) {
    super(reason);
    this.name = 'RelayAdmissionError';
  }
}
