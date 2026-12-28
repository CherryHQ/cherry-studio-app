import { installLogWriter, type LogRecord } from '@logger';
import { createRef, type Ref, useImperativeHandle } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PermissionStatuses } from '@/shared/contracts/permissions';

import { useSaveImagesToPhotos } from '../useSaveImageToPhotos';

const mockCreateAsset = jest.fn();
const mockToast = { show: jest.fn() };
const mockAlert = { confirm: jest.fn() };
const granted: PermissionStatuses = { 'photos.write': { state: 'granted', canAskAgain: false } };
const mockPermissions = {
  getStatuses: jest.fn<Promise<PermissionStatuses>, []>(),
  request: jest.fn(async () => granted),
};

jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: mockAlert }),
  useToast: () => ({ toast: mockToast }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/frontend/data', () => ({ useBackendModule: () => mockPermissions }));
jest.mock('expo-media-library', () => ({
  Asset: { create: (uri: string) => mockCreateAsset(uri) },
}));
// An enabled sharing setting must never affect local Photos output.
jest.mock('../useExportWatermark', () => ({
  useExportWatermark: () => () => ({ kind: 'cherry' }),
}));
jest.mock('../prepareImageExport', () => ({
  prepareImageExport: async () => ({ uri: 'file:///signed.png', release() {} }),
}));

type SaveImages = ReturnType<typeof useSaveImagesToPhotos>;
function Probe({ ref }: { ref: Ref<SaveImages> }) {
  const save = useSaveImagesToPhotos();
  useImperativeHandle(ref, () => save, [save]);
  return null;
}

const readImage = async () => [{ uri: 'file:///painting.png' }];
const failedToast = { label: 'imageActions.saveFailed', variant: 'danger' };
const logs: LogRecord[] = [];
let uninstallLogWriter: () => void;
let renderer: ReactTestRenderer | undefined;
let save: SaveImages;

function unmount() {
  act(() => renderer?.unmount());
  renderer = undefined;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateAsset.mockReset();
  mockPermissions.getStatuses.mockReset().mockResolvedValue(granted);
  AppState.currentState = 'active';
  logs.length = 0;
  uninstallLogWriter = installLogWriter((record) => logs.push(record));
  const ref = createRef<SaveImages>();
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  save = ref.current!;
});

afterEach(() => {
  unmount();
  uninstallLogWriter();
  jest.restoreAllMocks();
});

test('saves each original image to Photos even when sharing watermark is enabled', async () => {
  await act(() =>
    save(async () => [{ uri: 'file:///original.jpg' }, { uri: 'file:///original.webp' }]),
  );
  expect(mockCreateAsset.mock.calls).toEqual([['file:///original.jpg'], ['file:///original.webp']]);
});

test('a skipped read after permission confirmation gives no feedback and allows another save', async () => {
  const read = jest.fn(async () => null);
  mockPermissions.getStatuses.mockResolvedValueOnce({
    'photos.write': { state: 'undetermined', canAskAgain: true },
  });
  await act(() => save(read));
  expect(read).not.toHaveBeenCalled();

  const [{ onConfirm }] = mockAlert.confirm.mock.calls[0];
  await act(() => onConfirm());
  expect(read).toHaveBeenCalledTimes(1);
  expect(mockCreateAsset).not.toHaveBeenCalled();
  expect(mockToast.show).not.toHaveBeenCalled();

  await act(() => save(readImage));
  expect(mockCreateAsset).toHaveBeenCalledWith('file:///painting.png');
});

test('waits for the foreground event before generating images after permission resolves', async () => {
  const read = jest.fn(readImage);
  const remove = jest.fn();
  let activate!: (state: AppStateStatus) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    activate = listener;
    return { remove };
  });
  AppState.currentState = 'inactive';
  let saving!: Promise<void>;
  await act(async () => {
    saving = save(read);
  });
  expect(read).not.toHaveBeenCalled();
  expect(mockCreateAsset).not.toHaveBeenCalled();

  await act(async () => {
    AppState.currentState = 'active';
    activate('active');
    await saving;
  });
  expect(mockCreateAsset).toHaveBeenCalledWith('file:///painting.png');
  expect(remove).toHaveBeenCalledTimes(1);
});

test('unmount cancels a save waiting for the foreground and never generates late images', async () => {
  const read = jest.fn(readImage);
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove });
  AppState.currentState = 'inactive';
  let saving!: Promise<void>;
  await act(async () => {
    saving = save(read);
  });
  unmount();
  await saving;
  expect(remove).toHaveBeenCalledTimes(1);
  expect(read).not.toHaveBeenCalled();
  expect(mockCreateAsset).not.toHaveBeenCalled();
  expect(logs).toHaveLength(0);
});

test('shows failure when the native write rejects', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockCreateAsset.mockRejectedValueOnce(new Error('Photo write failed'));

  await act(() => save(readImage));

  expect(mockToast.show.mock.calls).toEqual([[failedToast]]);
});

test('shows failure for an empty image list', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});

  await act(() => save(async () => []));

  expect(mockCreateAsset).not.toHaveBeenCalled();
  expect(mockToast.show.mock.calls).toEqual([[failedToast]]);
});

test.each(['prepare', 'create_asset'] as const)(
  'records a late %s rejection after unmount without showing a toast',
  async (phase) => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const pending = Promise.withResolvers<never>();
    const read = jest.fn(phase === 'prepare' ? () => pending.promise : readImage);
    if (phase === 'create_asset') mockCreateAsset.mockReturnValueOnce(pending.promise);
    let saving!: Promise<void>;
    await act(async () => {
      saving = save(read);
    });
    expect(phase === 'prepare' ? read : mockCreateAsset).toHaveBeenCalledTimes(1);

    unmount();
    pending.reject(new Error('Operation failed'));
    await saving;

    expect(mockToast.show).not.toHaveBeenCalled();
    expect(logs).toEqual([expect.objectContaining({ phase })]);
  },
);

test('shows failure and logs the error status returned by the permissions service', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockPermissions.getStatuses.mockResolvedValueOnce({
    'photos.write': { state: 'error', canAskAgain: false },
  });
  const read = jest.fn(readImage);

  await act(() => save(read));

  expect(read).not.toHaveBeenCalled();
  expect(mockToast.show.mock.calls).toEqual([[failedToast]]);
  expect(logs).toEqual([
    expect.objectContaining({ level: 'warn', phase: 'download', code: 'error' }),
  ]);
});
