import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ResolvedFileEntry } from '@/frontend/hooks/file';

import { FileEntryIcon } from '../FileEntryPreview';

const mockUseOpenFileEntry = jest.fn(() => ({ openFileEntry: jest.fn() }));
const mockFilePreview = jest.fn((_props: Record<string, unknown>) => null);

jest.mock('../hooks/useOpenFileEntry', () => ({
  useOpenFileEntry: () => mockUseOpenFileEntry(),
}));

jest.mock('@cherrystudio/ui/components', () => ({
  FileAttachmentPreview: () => null,
  FilePlaceholder: () => null,
  FilePreview: (props: Record<string, unknown>) => {
    mockFilePreview(props);
    return null;
  },
  AttachmentImage: () => null,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('FileEntryIcon', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockUseOpenFileEntry.mockClear();
    mockFilePreview.mockClear();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('renders a display-only FilePreview without calling useOpenFileEntry', () => {
    const item = {
      entry: {
        createdAt: 1,
        filename: 'report.pdf',
        id: 'entry-1',
        mediaType: 'application/pdf',
        size: 128,
        updatedAt: 2,
      },
      isPreviewLoading: false,
      uri: 'file:///report.pdf',
    } as unknown as ResolvedFileEntry;

    act(() => {
      renderer = create(<FileEntryIcon item={item} />);
    });

    expect(mockUseOpenFileEntry).not.toHaveBeenCalled();
    expect(mockFilePreview).toHaveBeenCalledTimes(1);
    expect(mockFilePreview.mock.calls[0]?.[0].onPress).toBeUndefined();
    expect(mockFilePreview.mock.calls[0]?.[0].variant).toBe('icon');
  });
});
