import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ResolvedFile } from '@/shared/contracts/file';
import { FileEntrySchema } from '@/shared/data/types/file';

import { FileShareSheet } from '../FileShareSheet';

let mockConvertFormat: string | undefined;

jest.mock('@test/cherry-ui/card-stack', () =>
  jest.requireActual('@test/cherry-ui').forward('CardStack'),
);
jest.mock('@test/cherry-ui/image', () => jest.requireActual('@test/cherry-ui').forward('Image'));

jest.mock('@cherrystudio/ui/components', () => ({
  ExportPreview: {
    ...jest.requireActual('@cherrystudio/ui/components').ExportPreview,
    Sheet: ({
      children,
      formatControls,
    }: {
      children: (inset: number) => unknown;
      formatControls?: unknown;
    }) => {
      const { createElement } = jest.requireActual('react');
      return createElement('ShareSheetHost', { formatControls }, children(0));
    },
  },
  // CardStack retains its foreground slot when the index changes.
  CardStack: ({
    index,
    renderItem,
    items,
    onIndexChange,
    surface,
  }: {
    index: number;
    items: readonly unknown[];
    onIndexChange: (nextIndex: number) => void;
    renderItem: (
      item: unknown,
      slot: { width: number; height: number; isFront: boolean },
    ) => unknown;
    surface?: string;
  }) => {
    const { createElement } = jest.requireActual('react');
    return createElement(
      'CardSlot',
      { onNext: () => onIndexChange(index + 1), surface },
      renderItem(items[index], { width: 290, height: 388, isFront: true }),
    );
  },
  Image: (props: object) => jest.requireActual('react').createElement('SharePreviewImage', props),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/appShell/fileExport', () => ({ useExportWatermark: jest.fn() }));
jest.mock('@/frontend/appShell/sharing/preview', () => ({
  useFileShareConversionPreview: (_request: unknown, format: string) => {
    mockConvertFormat = format;
    return {};
  },
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  ...jest.requireActual('@/frontend/components/FileEntryPreview/utils/fileEntryPresentation'),
  LoadedFileEntryPreview: (props: object) =>
    jest.requireActual('react').createElement('LoadedFileEntryPreview', props),
}));
jest.mock('../../hooks/useShareDelivery', () => ({ useShareDelivery: () => ({}) }));
function makeRequest(
  files: ResolvedFile[],
  allowConversion = false,
): Parameters<typeof FileShareSheet>[0]['request'] {
  return {
    allowConversion,
    cleanups: new Set(),
    files,
    id: 'share-preview',
    kind: 'files' as const,
    operations: new Set(),
    resolve: jest.fn(),
    timer: 0 as unknown as ReturnType<typeof setTimeout>,
    watermark: 'none' as const,
  };
}

function makeFile(filename: string, index: number, mediaType = 'image/png'): ResolvedFile {
  return {
    entry: FileEntrySchema.parse({
      createdAt: 1,
      filename,
      id: `00000000-0000-7000-8000-00000000000${index + 1}`,
      mediaType,
      provenance: 'imported',
      size: 128,
      updatedAt: 1,
    }),
    uri: `file:///documents/${filename}`,
  };
}

describe('FileShareSheet', () => {
  let renderer: ReactTestRenderer;
  afterEach(() => act(() => renderer.unmount()));

  beforeEach(() => {
    mockConvertFormat = undefined;
  });

  it('renders the next image after the foreground card fails to load', () => {
    const files = ['broken.png', 'healthy.png'].map((filename, index) => makeFile(filename, index));
    act(() => {
      renderer = create(<FileShareSheet request={makeRequest(files)} onClose={jest.fn()} />);
    });

    act(() =>
      renderer.root
        .findByType('SharePreviewImage' as never)
        .props.onError({ error: 'decode failed' }),
    );
    expect(renderer.root.findAllByType('SharePreviewImage' as never)).toHaveLength(0);

    act(() => renderer.root.findByType('CardSlot' as never).props.onNext());
    expect(renderer.root.findByType('SharePreviewImage' as never).props.source).toEqual({
      uri: files[1].uri,
    });
  });

  it.each([
    { width: 1024, height: 1024, fittedWidth: 290, fittedHeight: 290 },
    { width: 1024, height: 512, fittedWidth: 290, fittedHeight: 145 },
    { width: 512, height: 1024, fittedWidth: 194, fittedHeight: 388 },
  ])(
    'fits an original $width × $height image within the card without stretching it',
    ({ width, height, fittedWidth, fittedHeight }) => {
      const files = ['first.png', 'next.png'].map((filename, index) => makeFile(filename, index));
      act(() => {
        renderer = create(<FileShareSheet request={makeRequest(files)} onClose={jest.fn()} />);
      });

      const slot = renderer.root.findByType('CardSlot' as never);
      expect(slot.props.surface).toBe('none');
      expect(mockConvertFormat).toBe('original');

      const image = () => renderer.root.findByType('SharePreviewImage' as never);
      expect(image().props.contentFit).toBe('contain');
      act(() => image().props.onLoad({ source: { width, height } }));

      expect(image().props.contentFit).toBe('cover');
      expect(
        slot.findAll(
          (node) =>
            node.props.style?.height === fittedHeight &&
            node.props.style?.width === fittedWidth &&
            node.findAllByType('SharePreviewImage' as never).length === 1,
        ).length,
      ).toBeGreaterThan(0);
    },
  );

  it('uses the original file entry and icon preview for a non-image file', () => {
    const files = [makeFile('notes.txt', 0, 'text/plain')];
    act(() => {
      renderer = create(<FileShareSheet request={makeRequest(files)} onClose={jest.fn()} />);
    });

    expect(renderer.root.findByType('LoadedFileEntryPreview' as never).props).toMatchObject({
      entry: files[0].entry,
      uri: files[0].uri,
      variant: 'icon',
    });
    expect(renderer.root.findAllByType('SharePreviewImage' as never)).toHaveLength(0);
  });
});
