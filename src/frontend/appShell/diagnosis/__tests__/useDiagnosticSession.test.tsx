import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { DiagnosticFeedbackContext } from '@/shared/contracts/diagnostics';
import { DiagnosticSessionError } from '@/shared/contracts/diagnosticSession';

import { useDiagnosticSession } from '../useDiagnosticSession';

const mockCreateSession = jest.fn();
const mockDiagnosticsModule = {
  createSession: mockCreateSession,
};

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockDiagnosticsModule,
}));

const baseContext: DiagnosticFeedbackContext = {
  entry: 'error',
  feature: 'chat',
  capturedAt: '2026-04-01T00:00:00.000Z',
};

type SessionState = ReturnType<typeof useDiagnosticSession>;

function Probe({
  context,
  onState,
}: {
  context: DiagnosticFeedbackContext;
  onState: (state: SessionState) => void;
}) {
  const state = useDiagnosticSession(context);
  useEffect(() => {
    onState(state);
  }, [onState, state]);
  return null;
}

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  renderer = undefined;
});

afterEach(() => {
  if (renderer) {
    act(() => renderer?.unmount());
  }
});

test('surfaces synchronous createSession validation errors as unavailable without crashing', async () => {
  let latestState: SessionState | undefined;
  mockCreateSession.mockImplementation(() => {
    throw new Error('Invalid diagnostic context');
  });

  await act(async () => {
    renderer = create(
      <Probe
        context={baseContext}
        onState={(state) => {
          latestState = state;
        }}
      />,
    );
    await Promise.resolve();
  });

  expect(latestState?.busy).toBeUndefined();
  expect(latestState?.error).toBe('unavailable');
});

test('preserves DiagnosticSessionError reasons thrown synchronously by createSession', async () => {
  let latestState: SessionState | undefined;
  mockCreateSession.mockImplementation(() => {
    throw new DiagnosticSessionError('stale');
  });

  await act(async () => {
    renderer = create(
      <Probe
        context={baseContext}
        onState={(state) => {
          latestState = state;
        }}
      />,
    );
    await Promise.resolve();
  });

  expect(latestState?.busy).toBeUndefined();
  expect(latestState?.error).toBe('stale');
});
