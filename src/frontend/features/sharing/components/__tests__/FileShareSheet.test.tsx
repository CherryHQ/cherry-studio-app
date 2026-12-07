import type { CardStackProps } from '@cherrystudio/ui/components';
import { act, create } from 'react-test-renderer';

import type { ResolvedFile } from '@/shared/contracts/file';
import { FileEntrySchema } from '@/shared/data/types/file';

import { FileShareSheet } from '../FileShareSheet';

jest.mock('@cherrystudio/ui/components', () => ({
  // CardStack retains its foreground slot when the index changes.
  CardStack: ({ index, renderItem, items, onIndexChange }: CardStackProps<unknown>) => {
    const { createElement } = jest.requireActual('react');
    return createElement(
      'CardSlot',
      { onNext: () => onIndexChange(index + 1) },
      renderItem(items[index], { width: 290, height: 388, isFront: true }),
    );
  },
  Image: (props: object) => jest.requireActual('react').createElement('SharePreviewImage', props),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/appShell/fileExport', () => ({ useExportWatermark: jest.fn() }));
jest.mock('@/frontend/appShell/sharing/preview', () => ({
  useFileShareConversionPreview: () => ({}),
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  ...jest.requireActual('@/frontend/components/FileEntryPreview/utils/fileEntryPresentation'),
  ...jest.requireActual('@/frontend/components/FileEntryPreview/PreviewImage'),
}));
jest.mock('../../hooks/useShareDelivery', () => ({ useShareDelivery: () => ({}) }));
jest.mock('../ShareSheet', () => ({
  ShareSheet: ({ children }: { children: (inset: number) => unknown }) => children(0),
}));

it('renders the next image after the foreground card fails to load', () => {
  const files: ResolvedFile[] = ['broken.png', 'healthy.png'].map((filename, index) => ({
    entry: FileEntrySchema.parse({
      createdAt: 1,
      filename,
      id: `00000000-0000-7000-8000-00000000000${index + 1}`,
      mediaType: 'image/png',
      provenance: 'imported',
      size: 128,
      updatedAt: 1,
    }),
    uri: `file:///documents/${filename}`,
  }));
  const request: Parameters<typeof FileShareSheet>[0]['request'] = {
    allowConversion: false,
    cleanups: new Set(),
    files,
    id: 'share-preview',
    kind: 'files',
    operations: new Set(),
    resolve: jest.fn(),
    timer: 0 as unknown as ReturnType<typeof setTimeout>,
    watermark: 'none',
  };
  let renderer: ReturnType<typeof create>;
  act(() => {
    renderer = create(<FileShareSheet request={request} onClose={jest.fn()} />);
  });

  act(() =>
    renderer.root
      .findByType('SharePreviewImage' as never)
      .props.onError({ error: 'decode failed' }),
  );
  expect(renderer!.root.findAllByType('SharePreviewImage' as never)).toHaveLength(0);

  act(() => renderer.root.findByType('CardSlot' as never).props.onNext());
  expect(renderer!.root.findByType('SharePreviewImage' as never).props.source).toEqual({
    uri: files[1].uri,
  });
});
