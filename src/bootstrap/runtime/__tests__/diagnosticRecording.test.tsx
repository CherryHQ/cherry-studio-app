import { installLogWriter, loggerService } from '@logger';
import { createRef, type Ref, useImperativeHandle } from 'react';
import { AppState } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createDiagnosticLogWriter } from '@/backend/services/diagnostics/diagnosticRecording';
import { projectDiagnosticLine } from '@/backend/services/diagnostics/sourceCollector';
import { installDiagnosticContextReader } from '@/backend/utils/diagnosticContext';
import { useSaveImagesToPhotos } from '@/frontend/appShell/fileExport/useSaveImageToPhotos';

const mockAppend = jest.fn<void, [unknown, Uint8Array]>();
const mockCreateAsset = jest.fn();
const mockGetStatuses = jest.fn(async () => ({
  'photos.write': { state: 'granted', canAskAgain: false },
}));

jest.mock('expo-file-system', () => ({
  File: class {
    exists = false;
  },
}));
jest.mock('@/backend/services/diagnostics/diagnosticFiles', () => ({
  ...jest.requireActual('@/backend/services/diagnostics/diagnosticFiles'),
  diagnosticDirectory: () => ({ create() {}, list: () => [] }),
  appendBytes: (file: unknown, bytes: Uint8Array) => mockAppend(file, bytes),
}));
jest.mock('expo-media-library', () => ({
  Asset: { create: (uri: string) => mockCreateAsset(uri) },
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ getStatuses: mockGetStatuses }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: {} }),
  useToast: () => ({ toast: { show() {} } }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

type SaveImages = ReturnType<typeof useSaveImagesToPhotos>;
function Probe({ ref }: { ref: Ref<SaveImages> }) {
  const save = useSaveImagesToPhotos();
  useImperativeHandle(ref, () => save, [save]);
  return null;
}

test('persists and exports distinct photo save failures without invoking crash capture', async () => {
  const captureException = jest.fn();
  const removeReporter = loggerService.setErrorReporter(captureException);
  installDiagnosticContextReader(() => ({ profileId: 'local' }));
  const uninstallWriter = installLogWriter(createDiagnosticLogWriter());
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  const ref = createRef<SaveImages>();
  let renderer!: ReactTestRenderer;
  const previousState = AppState.currentState;
  AppState.currentState = 'active';
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    const uri = 'file:///private/painting.png';
    const read = async () => [{ uri }];
    const failure = new Error(`Cannot open ${uri}`);
    await act(() =>
      ref.current!(async () => {
        throw failure;
      }),
    );
    mockCreateAsset.mockRejectedValueOnce(failure);
    await act(() => ref.current!(read));
    mockGetStatuses.mockRejectedValueOnce(failure);
    await act(() => ref.current!(read));
    mockCreateAsset.mockRejectedValueOnce(Object.assign(failure, { code: 'ERR_PHOTO_WRITE' }));
    await act(() => ref.current!(read));
    await act(() => ref.current!(async () => []));

    const lines = mockAppend.mock.calls.map(([, data]) => data);
    const expected = [
      { phase: 'prepare', 'error.type': 'Error' },
      { phase: 'create_asset', 'error.type': 'Error' },
      { phase: 'download', 'error.type': 'Error' },
      { phase: 'create_asset', 'error.type': 'Error', code: 'ERR_PHOTO_WRITE' },
      { phase: 'prepare', code: 'empty-images' },
    ].map((facts) => ({
      message: 'Failed to save image to Photos',
      facts: { operation: 'saveToPhotos', ...facts },
    }));
    const decoder = new TextDecoder();
    expect(lines.map((data) => JSON.parse(decoder.decode(data)))).toMatchObject(expected);
    const range = { fromMs: 0, toMs: Date.now(), profileId: 'local' };
    const exported = lines.map((data) => {
      const line = projectDiagnosticLine({ data, tooLarge: false }, 'logs', range);
      if (!line || line === 'malformed') throw new Error('Expected a diagnostic log line');
      return decoder.decode(line.data);
    });
    expect(exported.map((line) => JSON.parse(line))).toMatchObject(expected);
    expect(exported.join('')).not.toContain(uri);
    expect(captureException).not.toHaveBeenCalled();
  } finally {
    act(() => renderer.unmount());
    AppState.currentState = previousState;
    consoleError.mockRestore();
    removeReporter();
    uninstallWriter();
    installDiagnosticContextReader(() => ({}));
  }
});
