import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type EffectCallback, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DesktopPairingProvider, useDesktopPairingInput } from '@/frontend/appShell/devicePairing';
import { BackendProvider } from '@/frontend/data';
import { DataApiProvider } from '@/frontend/data/DataApiProvider';
import type { Backend } from '@/shared/contracts';
import type { DesktopPairingProgress } from '@/shared/contracts/desktopConnections';
import { DataApiError, ErrorCode } from '@/shared/data/api/errors';
import type { PairDesktopConnectionDto } from '@/shared/data/api/schemas/desktopConnections';
import type { ApiClient } from '@/shared/data/api/types';
import type { DesktopConnection } from '@/shared/data/types/desktopConnection';

import { pairingCancelDestination } from '../pairingCancelDestination';
import { useDesktopPairing } from '../useDesktopPairing';

let mockFocusEffect: EffectCallback | undefined;
let mockFocusCleanup: ReturnType<EffectCallback> | undefined;

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: EffectCallback) => {
    const { useEffect } = jest.requireActual('react');
    useEffect(() => {
      mockFocusEffect = effect;
      mockFocusCleanup = effect();
      return () => {
        mockFocusCleanup?.();
        mockFocusCleanup = undefined;
        if (mockFocusEffect === effect) mockFocusEffect = undefined;
      };
    }, [effect]);
  },
}));

const input: PairDesktopConnectionDto = {
  t: 'cherry-studio-pair',
  v: 2,
  name: 'Desktop',
  desktopIdentity: 'desktop',
  invitationId: 'invitation',
  invitationSecret: 'secret',
  ips: ['192.168.1.2'],
  port: 23333,
  protocolVersions: [1],
  capabilities: ['agent'],
};
const connection: DesktopConnection = {
  alias: null,
  defaultName: 'Desktop',
  id: 'desktop',
  name: 'Desktop',
  status: 'paired',
  capabilities: ['agent'],
  configuredEndpoints: [],
  lastFetchedAt: null,
};
let latest: ReturnType<typeof useDesktopPairing>;
let handoff: ReturnType<typeof useDesktopPairingInput>;
function Harness({ value }: { value: PairDesktopConnectionDto | null }) {
  const pairing = useDesktopPairing(value);
  useEffect(() => {
    latest = pairing;
  }, [pairing]);
  return null;
}
function HandoffHarness() {
  const input = useDesktopPairingInput();
  useEffect(() => {
    handoff = input;
  }, [input]);
  return null;
}

describe('desktop pairing workflow', () => {
  let renderer: ReactTestRenderer;
  let client: QueryClient;
  let signal: AbortSignal;
  let report: (progress: DesktopPairingProgress) => void;
  let resolve: (connection: DesktopConnection) => void;
  let reject: (error: Error) => void;
  let pair: jest.Mock;
  let changed: (paths: readonly string[]) => void;
  const dataApi: ApiClient = {
    delete: jest.fn(),
    get: jest.fn(),
    patch: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    subscribeChanges: (listener) => {
      changed = listener;
      return () => {};
    },
  };

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    pair = jest.fn((_input, abortSignal, onProgress) => {
      signal = abortSignal;
      report = onProgress;
      return new Promise<DesktopConnection>((done, fail) => {
        resolve = done;
        reject = fail;
      });
    });
  });
  afterEach(async () => {
    await act(async () => renderer?.unmount());
    client.clear();
  });
  async function mount(value: PairDesktopConnectionDto | null = input) {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <BackendProvider backend={{ desktopConnections: { pair } } as unknown as Backend}>
            <DataApiProvider dataApi={dataApi}>
              <Harness value={value} />
            </DataApiProvider>
          </BackendProvider>
        </QueryClientProvider>,
      );
    });
  }

  it('keeps genuine progress visible and completes only after pairing resolves', async () => {
    client.setQueryData(['/desktop-connections'], []);
    await mount();
    await act(async () => report({ stage: 'connecting' }));
    await act(async () =>
      report({ stage: 'waiting', claim: { verificationCode: '123456', expiresAt: 'later' } }),
    );
    expect(latest.progress.map((event) => event.stage)).toEqual(['connecting', 'waiting']);
    expect(latest.connection).toBeUndefined();
    await act(async () => resolve(connection));
    expect(latest.connection).toEqual(connection);
    expect(client.getQueryState(['/desktop-connections'])?.isInvalidated).toBe(false);
    await act(async () =>
      changed(['/desktop-connections', `/desktop-connections/${connection.id}`]),
    );
    expect(client.getQueryState(['/desktop-connections'])?.isInvalidated).toBe(true);
  });

  it('retains the failed step and cause without presenting success', async () => {
    await mount();
    await act(async () => report({ stage: 'connecting' }));
    const failure = new Error('unreachable');
    await act(async () => reject(failure));
    expect(latest.error).toBe(failure);
    expect(latest.progress).toEqual([{ stage: 'connecting' }]);
    expect(latest.connection).toBeUndefined();
  });

  it('drops the missing re-pair ID so retry scans and back navigation start from the connection list', async () => {
    await mount({ ...input, connectionId: 'missing-connection' });
    expect(latest.repairConnectionId).toBe('missing-connection');
    await act(async () =>
      reject(new DataApiError(ErrorCode.NOT_FOUND, 'missing', { reason: 'connection-not-found' })),
    );

    expect(latest.repairConnectionId).toBeUndefined();
    expect(pairingCancelDestination(latest.repairConnectionId)).toBe(
      '/settings/device-connections',
    );
    expect(latest.connection).toBeUndefined();
  });

  it('keeps the re-pair context for failures that do not identify a missing connection', async () => {
    await mount({ ...input, connectionId: 'existing-connection' });
    await act(async () => reject(new DataApiError(ErrorCode.NOT_FOUND, 'other resource')));

    expect(latest.repairConnectionId).toBe('existing-connection');
  });

  it('cancels on leaving and ignores late progress and completion', async () => {
    await mount();
    await act(async () => report({ stage: 'connecting' }));
    await act(async () => renderer.unmount());
    expect(signal.aborted).toBe(true);
    await act(async () => {
      report({ stage: 'saving' });
      resolve(connection);
    });
    expect(latest.progress).toEqual([{ stage: 'connecting' }]);
    expect(latest.connection).toBeUndefined();
  });

  it('does not pair when a route is reopened without a scanned invitation', async () => {
    await mount(null);
    expect(pair).not.toHaveBeenCalled();
    expect(latest.progress).toEqual([]);
  });

  it('does not re-pair a consumed invitation when returning focus after completion', async () => {
    await mount();
    await act(async () => report({ stage: 'connecting' }));
    await act(async () => resolve(connection));
    expect(latest.connection).toEqual(connection);
    expect(pair).toHaveBeenCalledTimes(1);

    // Simulate screen blur and refocus while still displaying the completed pairing result.
    await act(async () => {
      mockFocusCleanup?.();
      mockFocusCleanup = mockFocusEffect?.();
    });

    expect(pair).toHaveBeenCalledTimes(1);
    expect(latest.connection).toEqual(connection);
    expect(latest.error).toBeUndefined();
  });

  it('hands credentials between pages in memory and clears them on consumption', async () => {
    await act(async () => {
      renderer = create(
        <DesktopPairingProvider>
          <HandoffHarness />
        </DesktopPairingProvider>,
      );
    });
    expect(handoff.input).toBeNull();
    await act(async () => handoff.setInput(input));
    expect(handoff.input).toEqual(input);
    await act(async () => handoff.setInput(null));
    expect(handoff.input).toBeNull();
    await act(async () => renderer.unmount());
    await act(async () => {
      renderer = create(
        <DesktopPairingProvider>
          <HandoffHarness />
        </DesktopPairingProvider>,
      );
    });
    expect(handoff.input).toBeNull();
  });
});
