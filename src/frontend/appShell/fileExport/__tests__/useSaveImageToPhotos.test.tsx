import { installLogWriter, type LogRecord } from '@logger';
import { createRef, type Ref, useImperativeHandle } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useSaveImagesToPhotos } from '../useSaveImageToPhotos';

const mockCreateAsset = jest.fn();
const mockToast = { show: jest.fn() };
const mockAlert = { confirm: jest.fn() };
const mockPermissions = {
  getStatuses: jest.fn(async () => ({
    'photos.write': { state: 'granted', canAskAgain: false },
  })),
  request: jest.fn(async () => ({
    'photos.write': { state: 'granted', canAskAgain: false },
  })),
  openSystemSettings: jest.fn(async () => undefined),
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

let logRecords: LogRecord[] = [];
let uninstallLogWriter: (() => void) | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateAsset.mockReset();
  mockPermissions.getStatuses.mockReset().mockResolvedValue({
    'photos.write': { state: 'granted', canAskAgain: false },
  });
  mockPermissions.request.mockReset().mockResolvedValue({
    'photos.write': { state: 'granted', canAskAgain: false },
  });
  mockPermissions.openSystemSettings.mockReset().mockResolvedValue(undefined);
  AppState.currentState = 'active';
  logRecords = [];
  uninstallLogWriter = installLogWriter((record) => {
    logRecords.push(record);
  });
});

afterEach(() => {
  uninstallLogWriter?.();
  uninstallLogWriter = undefined;
});

test('saves each original image to Photos even when sharing watermark is enabled', async () => {
  const ref = createRef<SaveImages>();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    await act(async () => {
      await ref.current!(async () => [
        { uri: 'file:///original.jpg' },
        { uri: 'file:///original.webp' },
      ]);
    });
    expect(mockCreateAsset.mock.calls).toEqual([
      ['file:///original.jpg'],
      ['file:///original.webp'],
    ]);
  } finally {
    act(() => renderer.unmount());
  }
});

test('a skipped read after permission confirmation gives no feedback and allows another save', async () => {
  const ref = createRef<SaveImages>();
  const read = jest.fn(async () => null);
  mockPermissions.getStatuses.mockResolvedValueOnce({
    'photos.write': { state: 'undetermined', canAskAgain: true },
  });
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    await act(async () => {
      await ref.current!(read);
    });
    expect(read).not.toHaveBeenCalled();

    const [{ onConfirm }] = mockAlert.confirm.mock.calls[0];
    await act(async () => {
      await onConfirm();
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(mockCreateAsset).not.toHaveBeenCalled();
    expect(mockToast.show).not.toHaveBeenCalled();

    await act(async () => {
      await ref.current!(async () => [{ uri: 'file:///retry.png' }]);
    });
    expect(mockCreateAsset).toHaveBeenCalledWith('file:///retry.png');
  } finally {
    act(() => renderer.unmount());
  }
});

test('waits for the foreground event before generating images after permission resolves', async () => {
  const ref = createRef<SaveImages>();
  const read = jest.fn(async () => [{ uri: 'file:///new.png' }]);
  const remove = jest.fn();
  let activate!: (state: AppStateStatus) => void;
  const subscribe = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      activate = listener as typeof activate;
      return { remove };
    });
  let renderer!: ReactTestRenderer;
  let saving!: Promise<void>;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    AppState.currentState = 'inactive';
    await act(async () => {
      saving = ref.current!(read);
    });
    expect(read).not.toHaveBeenCalled();
    expect(mockCreateAsset).not.toHaveBeenCalled();
    await act(async () => {
      AppState.currentState = 'active';
      activate('active');
      await saving;
    });
    expect(mockCreateAsset).toHaveBeenCalledWith('file:///new.png');
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    act(() => renderer.unmount());
    subscribe.mockRestore();
  }
});

test('unmount cancels a save waiting for the foreground and never generates late images', async () => {
  const ref = createRef<SaveImages>();
  const read = jest.fn(async () => [{ uri: 'file:///late.png' }]);
  const remove = jest.fn();
  const subscribe = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove });
  let renderer!: ReactTestRenderer;
  let saving!: Promise<void>;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    AppState.currentState = 'inactive';
    await act(async () => {
      saving = ref.current!(read);
    });
    act(() => renderer.unmount());
    await saving;
    expect(remove).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
    expect(mockCreateAsset).not.toHaveBeenCalled();
  } finally {
    AppState.currentState = 'active';
    subscribe.mockRestore();
  }
});

test('logs structured, path-redacted error metadata when MediaLibrary.Asset.create fails', async () => {
  const nativeError = Object.assign(
    new Error(
      'Failed to open file:///data/user/0/com.cherry.app/files/user-42/secret-painting.png at /storage/emulated/0/DCIM/secret.png',
    ),
    { code: 'ERR_MEDIA_LIBRARY_CREATE_FAILED' },
  );
  mockCreateAsset.mockRejectedValueOnce(nativeError);
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const ref = createRef<SaveImages>();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    await act(async () => {
      await ref.current!(async () => [
        { uri: 'file:///data/user/0/com.cherry.app/files/user-42/secret-painting.png' },
      ]);
    });

    expect(mockToast.show).toHaveBeenCalledWith({
      label: 'imageActions.saveFailed',
      variant: 'danger',
    });
    expect(logRecords).toHaveLength(1);
    const record = logRecords[0]!;
    expect(record.level).toBe('error');
    expect(record.module).toBe('SaveImageToPhotos');
    expect(record.error).toBeInstanceOf(Error);
    expect((record.error as Error).message).not.toContain('secret-painting.png');
    expect((record.error as Error).message).not.toContain('user-42');
    expect((record.error as Error).message).not.toContain('/storage/emulated/0');
    expect(record.data).toEqual([
      expect.objectContaining({
        operation: 'saveToPhotos',
        stage: 'create-asset',
        platform: Platform.OS,
        platformVersion: Platform.Version,
        uriKind: 'file',
        code: 'ERR_MEDIA_LIBRARY_CREATE_FAILED',
        errorName: 'Error',
        imageCount: 1,
        imageIndex: 0,
      }),
    ]);
    const serialized = JSON.stringify({
      ...record,
      errorMessage: (record.error as Error).message,
    });
    expect(serialized).not.toContain('secret-painting.png');
    expect(serialized).not.toContain('user-42');
    expect(serialized).not.toContain('/data/user/0');
    expect(serialized).not.toContain('/storage/emulated/0');
  } finally {
    act(() => renderer.unmount());
    consoleError.mockRestore();
  }
});

test('logs structured errors when permission lookup or request throws', async () => {
  mockPermissions.getStatuses.mockRejectedValueOnce(
    Object.assign(new Error('Permission bridge failed'), { code: 'E_PERM_LOOKUP' }),
  );
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const ref = createRef<SaveImages>();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    await act(async () => {
      await ref.current!(async () => [{ uri: 'file:///painting.png' }]);
    });

    expect(mockToast.show).toHaveBeenCalledWith({
      label: 'imageActions.saveFailed',
      variant: 'danger',
    });
    expect(logRecords).toHaveLength(1);
    expect(logRecords[0]).toMatchObject({
      level: 'error',
      module: 'SaveImageToPhotos',
      data: [
        expect.objectContaining({
          operation: 'saveToPhotos',
          stage: 'permission-check',
          code: 'E_PERM_LOOKUP',
          platform: Platform.OS,
        }),
      ],
    });

    logRecords = [];
    mockPermissions.getStatuses.mockResolvedValueOnce({
      'photos.write': { state: 'undetermined', canAskAgain: true },
    });
    mockPermissions.request.mockRejectedValueOnce(new Error('Request dialog crashed'));
    await act(async () => {
      await ref.current!(async () => [{ uri: 'file:///painting.png' }]);
    });
    const [{ onConfirm }] = mockAlert.confirm.mock.calls[0];
    await act(async () => {
      await onConfirm();
    });

    expect(logRecords).toHaveLength(1);
    expect(logRecords[0]).toMatchObject({
      level: 'error',
      module: 'SaveImageToPhotos',
      data: [
        expect.objectContaining({
          operation: 'saveToPhotos',
          stage: 'permission-request',
          platform: Platform.OS,
        }),
      ],
    });
  } finally {
    act(() => renderer.unmount());
    consoleError.mockRestore();
  }
});

test('logs a warning when photos.write permission is unavailable or in error state', async () => {
  mockPermissions.getStatuses.mockResolvedValueOnce({
    'photos.write': { state: 'unavailable', canAskAgain: false, reason: 'unsupported' } as never,
  });
  const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const ref = createRef<SaveImages>();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    await act(async () => {
      await ref.current!(async () => [{ uri: 'file:///painting.png' }]);
    });

    expect(mockToast.show).toHaveBeenCalledWith({
      label: 'imageActions.saveFailed',
      variant: 'danger',
    });
    expect(logRecords).toHaveLength(1);
    expect(logRecords[0]).toMatchObject({
      level: 'warn',
      module: 'SaveImageToPhotos',
      operation: 'saveToPhotos',
      stage: 'permission-check',
      permissionState: 'unavailable',
      permissionReason: 'unsupported',
      platform: Platform.OS,
    });
  } finally {
    act(() => renderer.unmount());
    consoleWarn.mockRestore();
  }
});

test('logs a warning when opening system settings fails', async () => {
  mockPermissions.getStatuses.mockResolvedValueOnce({
    'photos.write': { state: 'denied', canAskAgain: false },
  });
  mockPermissions.openSystemSettings.mockRejectedValueOnce(new Error('Activity not found'));
  const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const ref = createRef<SaveImages>();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    await act(async () => {
      await ref.current!(async () => [{ uri: 'file:///painting.png' }]);
    });
    const [{ onConfirm }] = mockAlert.confirm.mock.calls[0];
    await act(async () => {
      await onConfirm();
    });

    expect(mockToast.show).toHaveBeenCalledWith({
      label: 'imageActions.openSettingsFailed',
      variant: 'danger',
    });
    expect(logRecords).toHaveLength(1);
    expect(logRecords[0]).toMatchObject({
      level: 'warn',
      module: 'SaveImageToPhotos',
      data: [
        expect.objectContaining({
          operation: 'saveToPhotos',
          stage: 'open-settings',
          platform: Platform.OS,
        }),
      ],
    });
  } finally {
    act(() => renderer.unmount());
    consoleWarn.mockRestore();
  }
});

test('fails with structured logging instead of claiming success on empty image list or blank URI', async () => {
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const ref = createRef<SaveImages>();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    await act(async () => {
      await ref.current!(async () => []);
    });
    expect(mockCreateAsset).not.toHaveBeenCalled();
    expect(mockToast.show).toHaveBeenLastCalledWith({
      label: 'imageActions.saveFailed',
      variant: 'danger',
    });
    expect(logRecords[0]).toMatchObject({
      level: 'error',
      module: 'SaveImageToPhotos',
      data: [
        expect.objectContaining({
          operation: 'saveToPhotos',
          stage: 'validate-uri',
          code: 'empty-images',
        }),
      ],
    });

    logRecords = [];
    await act(async () => {
      await ref.current!(async () => [{ uri: '   ' }]);
    });
    expect(mockCreateAsset).not.toHaveBeenCalled();
    expect(mockToast.show).toHaveBeenLastCalledWith({
      label: 'imageActions.saveFailed',
      variant: 'danger',
    });
    expect(logRecords[0]).toMatchObject({
      level: 'error',
      module: 'SaveImageToPhotos',
      data: [
        expect.objectContaining({
          operation: 'saveToPhotos',
          stage: 'validate-uri',
          uriKind: 'empty',
          code: 'invalid-uri',
        }),
      ],
    });
  } finally {
    act(() => renderer.unmount());
    consoleError.mockRestore();
  }
});

test('normalizes bare absolute local file paths to file:// URIs before saving', async () => {
  const ref = createRef<SaveImages>();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  try {
    await act(async () => {
      await ref.current!(async () => [
        { uri: '/data/user/0/com.cherry.app/files/my painting.png' },
        { uri: 'content://media/external/images/media/42' },
      ]);
    });

    expect(mockCreateAsset.mock.calls).toEqual([
      ['file:///data/user/0/com.cherry.app/files/my%20painting.png'],
      ['content://media/external/images/media/42'],
    ]);
    expect(mockToast.show).toHaveBeenCalledWith({
      label: 'imageActions.saved',
      variant: 'success',
    });
    expect(logRecords).toHaveLength(0);
  } finally {
    act(() => renderer.unmount());
  }
});

test('does not log or toast an error when unmount aborts an in-flight save', async () => {
  let rejectCreate!: (reason?: unknown) => void;
  mockCreateAsset.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        rejectCreate = reject;
      }),
  );
  const ref = createRef<SaveImages>();
  let renderer!: ReactTestRenderer;
  let saving!: Promise<void>;
  act(() => {
    renderer = create(<Probe ref={ref} />);
  });
  await act(async () => {
    saving = ref.current!(async () => [{ uri: 'file:///inflight.png' }]);
  });
  act(() => renderer.unmount());
  rejectCreate(new Error('Aborted late'));
  await saving;

  expect(logRecords).toHaveLength(0);
  expect(mockToast.show).not.toHaveBeenCalled();
});
