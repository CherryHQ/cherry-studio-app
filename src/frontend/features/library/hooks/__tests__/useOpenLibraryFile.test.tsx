import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ResolvedFile } from '@/shared/contracts/file';
import { FileEntrySchema } from '@/shared/data/types/file';

import { useOpenLibraryFile } from '../useOpenLibraryFile';

const mockPush = jest.fn();
const mockOpenFileEntry = jest.fn();
const mockGet = jest.fn();
const mockResolveUris = jest.fn();
const mockToastShow = jest.fn();

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  useOpenFileEntry: () => ({ openFileEntry: mockOpenFileEntry }),
}));
jest.mock('@/frontend/data', () => ({
  useApiClient: () => ({ get: mockGet }),
  useBackendModule: () => ({ resolveUris: mockResolveUris }),
}));

const firstEntryId = '00000000-0000-4000-8000-000000000001';
const secondEntryId = '00000000-0000-4000-8000-000000000002';

function file(
  provenance: 'generated' | 'imported',
  mediaType = 'image/png',
  id = firstEntryId,
): ResolvedFile {
  return {
    entry: FileEntrySchema.parse({
      createdAt: 1,
      filename: 'image.png',
      id,
      mediaType,
      provenance,
      size: 1,
      updatedAt: 1,
    }),
    uri: 'file:///image.png',
  };
}

let open: ReturnType<typeof useOpenLibraryFile>;
function Probe() {
  const current = useOpenLibraryFile();
  useLayoutEffect(() => {
    open = current;
  });
  return null;
}

describe('useOpenLibraryFile', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockReset();
    mockResolveUris.mockReset();
    mockToastShow.mockReset();
    act(() => {
      renderer = create(<Probe />);
    });
  });

  afterEach(() => act(() => renderer.unmount()));

  it('opens the painting board focused on an image a painting generated', async () => {
    mockGet.mockResolvedValue({ id: 'painting-1' });

    await act(() => open(file('generated')));

    expect(mockGet).toHaveBeenCalledWith(
      '/paintings/by-output/00000000-0000-4000-8000-000000000001',
    );
    expect(mockPush).toHaveBeenCalledWith({
      params: { fileEntryId: '00000000-0000-4000-8000-000000000001', paintingId: 'painting-1' },
      pathname: '/paintings',
    });
    expect(mockOpenFileEntry).not.toHaveBeenCalled();
  });

  it('ignores repeated presses while the painting lookup is in flight', async () => {
    let resolvePainting!: (painting: { id: string }) => void;
    mockGet.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePainting = resolve;
      }),
    );
    const image = file('generated');
    const firstPress = open(image);
    await open(image);

    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();

    resolvePainting({ id: 'painting-1' });
    await firstPress;
    expect(mockPush).toHaveBeenCalledTimes(1);

    mockGet.mockResolvedValueOnce({ id: 'painting-1' });
    await open(image);
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(mockPush).toHaveBeenCalledTimes(2);
  });

  it('falls back to the file viewer when no painting owns the generated image', async () => {
    mockGet.mockResolvedValue(null);

    await act(() => open(file('generated')));

    expect(mockPush).not.toHaveBeenCalled();
    expect(mockOpenFileEntry).toHaveBeenCalledTimes(1);
  });

  it('opens a different imported file immediately and ignores the pending lookup fallback', async () => {
    const lookup = Promise.withResolvers<null>();
    mockGet.mockReturnValueOnce(lookup.promise);
    const pending = open(file('generated'));
    const imported = file('imported', 'image/png', secondEntryId);

    await open(imported);
    expect(mockOpenFileEntry).toHaveBeenCalledWith(imported, expect.any(Function));

    lookup.resolve(null);
    await pending;
    expect(mockOpenFileEntry).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it.each(['first', 'last'] as const)(
    'opens only the latest painting when the superseded lookup resolves %s',
    async (firstLookupResolves) => {
      const firstLookup = Promise.withResolvers<{ id: string }>();
      const secondLookup = Promise.withResolvers<{ id: string }>();
      mockGet.mockReturnValueOnce(firstLookup.promise).mockReturnValueOnce(secondLookup.promise);
      const firstPress = open(file('generated'));
      const secondImage = file('generated', 'image/png', secondEntryId);
      const secondPress = open(secondImage);
      expect(mockGet).toHaveBeenNthCalledWith(2, `/paintings/by-output/${secondEntryId}`);

      if (firstLookupResolves === 'first') {
        firstLookup.resolve({ id: 'painting-1' });
        await firstPress;
        expect(mockPush).not.toHaveBeenCalled();
        await open(secondImage);
        expect(mockGet).toHaveBeenCalledTimes(2);
      }

      secondLookup.resolve({ id: 'painting-2' });
      await secondPress;
      firstLookup.resolve({ id: 'painting-1' });
      await firstPress;

      expect(mockPush).toHaveBeenCalledTimes(1);
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/paintings',
        params: { fileEntryId: secondEntryId, paintingId: 'painting-2' },
      });
      expect(mockOpenFileEntry).not.toHaveBeenCalled();
    },
  );

  it('falls back to the file viewer when the lookup fails', async () => {
    mockGet.mockRejectedValue(new Error('offline'));

    await act(() => open(file('generated')));

    expect(mockOpenFileEntry).toHaveBeenCalledTimes(1);
  });

  it('opens imported images and generated documents without asking for a painting', async () => {
    await act(() => open(file('imported')));
    await act(() => open(file('generated', 'text/plain')));

    expect(mockGet).not.toHaveBeenCalled();
    expect(mockOpenFileEntry).toHaveBeenCalledTimes(2);
  });

  it('forwards allowOutsideList and resolves missing URIs under the shared request token', async () => {
    const uriLookup = Promise.withResolvers<Array<{ uri?: string }>>();
    mockResolveUris.mockReturnValueOnce(uriLookup.promise);
    const searchItem = file('imported', 'application/pdf', firstEntryId);
    const pendingSearchOpen = open({ entry: searchItem.entry }, { allowOutsideList: true });

    const listItem = file('imported', 'image/png', secondEntryId);
    await act(() => open(listItem));
    expect(mockOpenFileEntry).toHaveBeenCalledWith(listItem, expect.any(Function));

    uriLookup.resolve([{ uri: 'file:///late-search.pdf' }]);
    await pendingSearchOpen;
    expect(mockOpenFileEntry).toHaveBeenCalledTimes(1);

    await act(() => open(searchItem, { allowOutsideList: true }));
    expect(mockOpenFileEntry).toHaveBeenLastCalledWith(searchItem, expect.any(Function), {
      allowOutsideList: true,
    });
  });

  it('shows feedback without rejecting when a file URI is unavailable or opening throws', async () => {
    const unavailable = file('imported', 'application/pdf', firstEntryId);
    mockResolveUris.mockResolvedValueOnce([{}]);

    await act(() => open({ entry: unavailable.entry }, { allowOutsideList: true }));
    expect(mockOpenFileEntry).not.toHaveBeenCalled();
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'filePreview.unavailable',
      variant: 'danger',
    });

    mockOpenFileEntry.mockImplementationOnce(() => {
      throw new Error('navigation failed');
    });
    await act(() => open(unavailable));
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'filePreview.openFailed',
      variant: 'danger',
    });
  });
});
