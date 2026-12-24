import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useMiniAppInstaller } from '../useMiniAppInstaller';

const mockToast = jest.fn();
const mockPush = jest.fn();
const mockApi = {
  previewFromFile: jest.fn(),
  previewFromUrl: jest.fn(),
  previewFromHtml: jest.fn(),
  installFromFile: jest.fn(),
  installFromHtml: jest.fn(),
  installFromUrl: jest.fn(),
};
jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToast } }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/frontend/data', () => ({ useBackendModule: () => mockApi }));

describe('mini app installer', () => {
  let installer: ReturnType<typeof useMiniAppInstaller>;
  let renderer: ReactTestRenderer;
  const preview = { manifest: { id: 'reviewed' } };
  const installed = { id: 'stored', manifest: { version: '2.0.0' } };
  const file = {
    kind: 'file',
    uri: 'file:///package',
    fileEntryId: 'entry',
    filename: 'mini.zip',
  } as const;
  function Probe() {
    installer = useMiniAppInstaller((key) => key);
    return null;
  }
  beforeEach(() => {
    jest.resetAllMocks();
    for (const method of [mockApi.previewFromFile, mockApi.previewFromUrl, mockApi.previewFromHtml])
      method.mockResolvedValue(preview);
    for (const method of [mockApi.installFromFile, mockApi.installFromUrl, mockApi.installFromHtml])
      method.mockResolvedValue(installed);
    act(() => {
      renderer = create(<Probe />);
    });
  });
  afterEach(() => act(() => renderer.unmount()));

  test.each([
    [
      file,
      mockApi.installFromFile,
      { uri: file.uri, fileEntryId: file.fileEntryId, filename: file.filename },
    ],
    [
      { kind: 'url', url: 'https://example.org/app' },
      mockApi.installFromUrl,
      { url: 'https://example.org/app' },
    ],
    [
      { kind: 'html', html: '<h1>Hello</h1>', title: 'Hello' },
      mockApi.installFromHtml,
      { html: '<h1>Hello</h1>', title: 'Hello', id: 'reviewed' },
    ],
  ] as const)(
    'binds %o to its review and opens the persisted app once',
    async (source, method, expected) => {
      await act(async () => {
        await installer.inspect(source);
      });
      const { onConfirm, preview: reviewed } = installer.sheetProps;
      const options = {
        reviewed: reviewed!,
        clearExistingData: true,
        grantedOptionalPermissions: [],
        openAfterInstall: true,
      };
      await act(async () => {
        await Promise.all([onConfirm(options), onConfirm(options)]);
      });
      expect(method).toHaveBeenCalledTimes(1);
      expect(method).toHaveBeenCalledWith(expected, {
        reviewed: preview,
        clearExistingData: true,
        grantedOptionalPermissions: [],
        signal: expect.any(AbortSignal),
      });
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/mini-apps/[appId]',
        params: { appId: 'stored' },
      });
      expect(installer.sheetProps.open).toBe(false);
    },
  );
  test('a failed installation keeps the review open with localized feedback', async () => {
    mockApi.installFromFile.mockRejectedValueOnce(new Error('internal failure'));
    await act(async () => {
      await installer.inspect(file);
    });
    await act(async () => {
      await installer.sheetProps.onConfirm({
        reviewed: installer.sheetProps.preview!,
        clearExistingData: false,
        grantedOptionalPermissions: [],
        openAfterInstall: true,
      });
    });
    expect(installer.sheetProps).toMatchObject({
      open: true,
      error: 'miniApps.error.installFailed',
    });
    expect(mockPush).not.toHaveBeenCalled();
  });
  test('one tap updates send the installed identity and never reopen the app', async () => {
    await act(async () => {
      await installer.update(file, 'existing');
    });
    expect(mockApi.installFromFile).toHaveBeenCalledWith(
      expect.objectContaining({ fileEntryId: 'entry' }),
      { reviewed: { updateAppId: 'existing' }, signal: expect.any(AbortSignal) },
    );
    expect(mockPush).not.toHaveBeenCalled();
  });
  test('a cancelled picker has no success or error feedback', async () => {
    await act(async () => {
      await installer.inspect(async () => null);
    });
    expect(mockApi.previewFromFile).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });
});
