import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FileEntrySchema } from '@/shared/data/types/file';

import { FileEntryImage } from '../FileEntryImage';

const mockUseQuery = jest.fn(() => ({
  data: { previewUri: 'file:///preview.png' as string | undefined },
  isError: false,
  isPending: false,
}));
const mockLoggerWarn = jest.fn();

jest.mock('@tanstack/react-query', () => ({
  useQuery: () => mockUseQuery(),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: {
    withContext: () => ({ warn: (...args: unknown[]) => mockLoggerWarn(...args) }),
  },
}));
jest.mock('@/frontend/data', () => ({
  queryKeys: { files: { previewUri: () => ['preview'] } },
  useBackendModule: () => ({ generatePreviewUri: jest.fn() }),
}));
jest.mock('../hooks/useOpenFileEntry', () => ({
  useOpenFileEntry: () => ({ openFileEntry: jest.fn() }),
}));
jest.mock('../PreviewImage', () => ({
  PreviewImage: (props: object) => jest.requireActual('react').createElement('PreviewImage', props),
}));
jest.mock('react-native-gesture-handler', () => ({
  Pressable: (props: object) => jest.requireActual('react').createElement('Pressable', props),
}));

const entry = FileEntrySchema.parse({
  createdAt: 1,
  filename: 'generated.png',
  id: '00000000-0000-7000-8000-000000000001',
  mediaType: 'image/png',
  provenance: 'generated',
  size: 1,
  updatedAt: 1,
});

test('keeps the reserved ratio when the decoded image matches it', () => {
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(
      <FileEntryImage entry={entry} initialAspectRatio={16 / 9} uri="file:///image.png" />,
    );
  });
  expect(renderer!.root.findByType(View).props.style.aspectRatio).toBe(16 / 9);

  act(() => {
    renderer!.root.findByType('PreviewImage').props.onLoad({
      source: { width: 1600, height: 900 },
    });
  });
  expect(renderer!.root.findByType(View).props.style.aspectRatio).toBe(16 / 9);
});

test('adopts the decoded ratio when the provider returns another shape', () => {
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(
      <FileEntryImage entry={entry} initialAspectRatio={16 / 9} uri="file:///image.png" />,
    );
  });

  act(() => {
    renderer!.root.findByType('PreviewImage').props.onLoad({
      source: { width: 1024, height: 1024 },
    });
  });
  expect(renderer!.root.findByType(View).props.style.aspectRatio).toBe(1);
});

test('continues to size other images from their decoded dimensions', () => {
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(<FileEntryImage entry={entry} uri="file:///image.png" />);
  });
  expect(renderer!.root.findByType(View).props.style.aspectRatio).toBe(1);

  act(() => {
    renderer!.root.findByType('PreviewImage').props.onLoad({
      source: { width: 1600, height: 900 },
    });
  });
  expect(renderer!.root.findByType(View).props.style.aspectRatio).toBe(16 / 9);
});

test('shows an explicit error state instead of falling back to a raw unreadable URI', () => {
  mockUseQuery.mockReturnValueOnce({
    data: { previewUri: undefined },
    isError: false,
    isPending: false,
  });
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(<FileEntryImage entry={entry} uri="file:///unreadable.png" />);
  });

  expect(renderer!.root.findAllByType('PreviewImage')).toHaveLength(0);
  const texts = renderer!.root.findAllByType('Text' as never).map((node) => node.props.children);
  expect(texts).toContain(entry.filename);
  expect(texts).toContain('fileViewer.previewFailed');
});

test('logs structured diagnostics when PreviewImage fails to render', () => {
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(<FileEntryImage entry={entry} uri="file:///image.png" />);
  });

  act(() => {
    renderer!.root.findByType('PreviewImage').props.onError({ error: 'decode error' });
  });

  expect(mockLoggerWarn).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      entryId: entry.id,
      mediaType: entry.mediaType,
      provenance: entry.provenance,
    }),
  );
});
