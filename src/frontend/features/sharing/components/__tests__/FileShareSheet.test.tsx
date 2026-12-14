import type { CardStackProps } from '@cherrystudio/ui/components';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ResolvedFile } from '@/shared/contracts/file';
import { FileEntrySchema } from '@/shared/data/types/file';

import { FileShareSheet } from '../FileShareSheet';

let mockConvertFormat: string | undefined;

jest.mock('../../../../../../packages/ui/src/components/card-stack', () => ({
  get CardStack() {
    return jest.requireMock('@cherrystudio/ui/components').CardStack;
  },
}));
jest.mock('../../../../../../packages/ui/src/components/image', () => ({
  get Image() {
    return jest.requireMock('@cherrystudio/ui/components').Image;
  },
}));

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
  CardStack: ({ index, renderItem, items, onIndexChange, surface }: CardStackProps<unknown>) => {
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
  beforeEach(() => {
    mockConvertFormat = undefined;
  });

  it('renders the next image after the foreground card fails to load', () => {
    const files = ['broken.png', 'healthy.png'].map((filename, index) => makeFile(filename, index));
    let renderer!: ReactTestRenderer;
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

  it('removes white letterbox framing and fits square or landscape photos to their loaded ratio', () => {
    const files = ['square.png', 'portrait.png'].map((filename, index) =>
      makeFile(filename, index),
    );
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<FileShareSheet request={makeRequest(files)} onClose={jest.fn()} />);
    });

    const slot = renderer.root.findByType('CardSlot' as never);
    expect(slot.props.surface).toBe('none');
    expect(mockConvertFormat).toBe('original');

    act(() =>
      renderer.root
        .findByType('SharePreviewImage' as never)
        .props.onLoad({ source: { width: 1024, height: 1024 } }),
    );

    const preview = renderer.root.findByType('SharePreviewImage' as never);
    expect(preview.props.contentFit).toBe('cover');
    expect(preview.props.className).not.toContain('bg-card');
    expect(
      renderer.root.findAll(
        (node) => node.props?.style?.height === 290 && node.props?.style?.width === 290,
      ).length,
    ).toBeGreaterThan(0);
    expect(
      renderer.root.findAll(
        (node) =>
          typeof node.props?.className === 'string' && node.props.className.includes('bg-card'),
      ),
    ).toHaveLength(0);
  });

  it('retains a card container for non-image file previews', () => {
    const files = [makeFile('notes.txt', 0, 'text/plain')];
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<FileShareSheet request={makeRequest(files)} onClose={jest.fn()} />);
    });

    renderer.root.findByType('LoadedFileEntryPreview' as never);
    expect(
      renderer.root.findAll(
        (node) =>
          typeof node.props?.className === 'string' && node.props.className.includes('bg-card'),
      ).length,
    ).toBeGreaterThan(0);
  });
});
