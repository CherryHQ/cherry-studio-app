import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { DiagnosticUploadResult } from '@/shared/contracts/diagnostics';

import { RecoveryScreen } from '../RecoveryScreen';

let mockUploadPress: (() => void) | undefined;

jest.mock('@cherrystudio/ui/layout', () => ({
  StateRegion: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ContentStack: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Typography: {
      Caption: ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>,
    },
  };
});

jest.mock('@cherrystudio/ui/shell', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    ContentState: {
      Error: ({ title, description }: { title: string; description: string }) => (
        <>
          <Text>{title}</Text>
          <Text>{description}</Text>
        </>
      ),
    },
    Button: ({
      children,
      disabled,
      onPress,
    }: {
      children: React.ReactNode;
      disabled?: boolean;
      onPress?: () => void;
    }) => {
      mockUploadPress = disabled ? undefined : onPress;
      return <Text>{`${disabled ? 'disabled:' : ''}${String(children)}`}</Text>;
    },
  };
});

beforeEach(() => {
  mockUploadPress = undefined;
});

test('transitions diagnostic upload across failed, submission_unknown, and uploaded states and aborts on unmount', async () => {
  const signals: AbortSignal[] = [];
  const onUpload = jest
    .fn<Promise<DiagnosticUploadResult>, [AbortSignal]>()
    .mockImplementationOnce(async (signal) => {
      signals.push(signal);
      return { status: 'submission_failed', reason: 'service_unavailable' };
    })
    .mockImplementationOnce(async (signal) => {
      signals.push(signal);
      return { status: 'submission_unknown' };
    })
    .mockImplementationOnce(async (signal) => {
      signals.push(signal);
      return { status: 'uploaded', reportId: 'diag-report-42' };
    });
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(
      <RecoveryScreen
        description="Failed"
        diagnosticsAction={{
          actionLabel: 'Upload logs',
          failedLabel: 'Upload failed',
          onUpload,
          unknownLabel: 'Submission may have succeeded',
          uploadedLabel: (id) => `Uploaded:${id}`,
          uploadingLabel: 'Uploading...',
        }}
        onRetry={jest.fn()}
        retryLabel="Retry"
        title="Error"
      />,
    );
  });

  expect(JSON.stringify(renderer!.toJSON())).toContain('Upload logs');

  await act(async () => {
    mockUploadPress?.();
  });
  expect(JSON.stringify(renderer!.toJSON())).toContain('Upload failed');

  await act(async () => {
    mockUploadPress?.();
  });
  expect(JSON.stringify(renderer!.toJSON())).toContain('Submission may have succeeded');

  await act(async () => {
    mockUploadPress?.();
  });
  expect(JSON.stringify(renderer!.toJSON())).toContain('Uploaded:diag-report-42');
  expect(onUpload).toHaveBeenCalledTimes(3);
  expect(signals.every((signal) => !signal.aborted)).toBe(true);
  await act(async () => renderer?.unmount());

  // Unmounting during an in-flight upload aborts the signal cleanly.
  let capturedSignal: AbortSignal | undefined;
  let resolvePending!: (result: DiagnosticUploadResult) => void;
  const pendingUpload = jest.fn((signal: AbortSignal) => {
    capturedSignal = signal;
    return new Promise<DiagnosticUploadResult>((resolve) => {
      resolvePending = resolve;
    });
  });
  await act(async () => {
    renderer = create(
      <RecoveryScreen
        description="Failed"
        diagnosticsAction={{
          actionLabel: 'Upload logs',
          failedLabel: 'Upload failed',
          onUpload: pendingUpload,
          uploadedLabel: (id) => `Uploaded:${id}`,
          uploadingLabel: 'Uploading...',
        }}
        onRetry={jest.fn()}
        retryLabel="Retry"
        title="Error"
      />,
    );
  });
  await act(async () => {
    mockUploadPress?.();
  });
  expect(capturedSignal?.aborted).toBe(false);
  await act(async () => renderer?.unmount());
  expect(capturedSignal?.aborted).toBe(true);
  await act(async () => {
    resolvePending({ status: 'uploaded', reportId: 'late-report' });
  });
});
