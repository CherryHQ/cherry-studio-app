import { connectRelayStream, RelayAccessGrantError } from '@cherrystudio/relay-client';

import { RelayAdmissionError } from '@/shared/contracts/relayAdmission';

import { openDesktopRelayStream } from '../relayConnection';
import { createRelaySocket } from '../relaySocket';

jest.mock('@cherrystudio/relay-client', () => ({
  connectRelayStream: jest.fn(),
  RelayAccessGrantError: class extends Error {
    reason: string;

    constructor(reason: string) {
      super(reason);
      this.reason = reason;
    }
  },
}));
jest.mock('../relaySocket', () => ({ createRelaySocket: jest.fn() }));

const targetId = 'a'.repeat(64);
const official = { origin: 'https://cherry-studio-relay.cherryai.com', targetId };
const dial = jest.mocked(connectRelayStream);
const stream = { abort: jest.fn() } as never;
const signal = () => new AbortController().signal;
const credential = (value: string) => ({ value, signal: signal() });

beforeEach(() => jest.resetAllMocks());

it('retains the credential-free handshake for a self-hosted origin', async () => {
  const getGrant = jest.fn();
  dial.mockResolvedValueOnce(stream);
  const relay = { origin: 'https://relay.example.com', targetId };
  await expect(openDesktopRelayStream(relay, signal(), getGrant)).resolves.toBe(stream);
  expect(getGrant).not.toHaveBeenCalled();
  expect(dial).toHaveBeenCalledWith(targetId, expect.objectContaining({ origin: relay.origin }));
  expect(dial.mock.calls[0][1]).not.toHaveProperty('accessGrant');
});

it('refreshes a refused official grant once and never opens an ungated socket', async () => {
  const getGrant = jest
    .fn()
    .mockResolvedValueOnce(credential('first.signature'))
    .mockResolvedValueOnce(credential('second.signature'));
  dial
    .mockRejectedValueOnce(new RelayAccessGrantError('upgrade_refused'))
    .mockRejectedValueOnce(new RelayAccessGrantError('upgrade_refused'));

  await expect(openDesktopRelayStream(official, signal(), getGrant)).rejects.toMatchObject({
    reason: 'relay-unavailable',
    retryable: false,
  });
  expect(getGrant.mock.calls).toEqual([[official.origin], [official.origin, 'first.signature']]);
  expect(dial.mock.calls.map(([, options]) => options.accessGrant)).toEqual([
    'first.signature',
    'second.signature',
  ]);
});

it('does not open an official socket when Cloud denies admission', async () => {
  const getGrant = jest
    .fn()
    .mockRejectedValue(new RelayAdmissionError('relay-entitlement-required'));
  await expect(openDesktopRelayStream(official, signal(), getGrant)).rejects.toMatchObject({
    reason: 'relay-entitlement-required',
  });
  expect(dial).not.toHaveBeenCalled();
  await expect(openDesktopRelayStream(official, signal())).rejects.toMatchObject({
    reason: 'relay-unavailable',
  });
  expect(dial).not.toHaveBeenCalled();
});

it('honors Relay capacity refusal without refreshing the grant', async () => {
  const getGrant = jest.fn().mockResolvedValue(credential('first.signature'));
  jest.mocked(createRelaySocket).mockReturnValue({ upgradeStatus: 503 } as never);
  dial.mockImplementation(async (_id, options) => {
    options.createSocket('wss://example.com/v1/relay');
    throw new RelayAccessGrantError('upgrade_refused');
  });
  await expect(openDesktopRelayStream(official, signal(), getGrant)).rejects.toMatchObject({
    reason: 'relay-unavailable',
    retryable: true,
  });
  expect(dial).toHaveBeenCalledTimes(1);
  expect(getGrant).toHaveBeenCalledTimes(1);
});

it('rejects a handshake completed after its account session was revoked', async () => {
  const account = new AbortController();
  const getGrant = jest
    .fn()
    .mockResolvedValue({ value: 'first.signature', signal: account.signal });
  dial.mockImplementationOnce(async (_id, options) => {
    account.abort();
    expect(options.signal.aborted).toBe(true);
    return stream;
  });
  await expect(openDesktopRelayStream(official, signal(), getGrant)).rejects.toMatchObject({
    reason: 'relay-sign-in-required',
  });
  expect(getGrant).toHaveBeenCalledTimes(1);
});
