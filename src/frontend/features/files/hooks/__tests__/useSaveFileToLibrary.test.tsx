import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FileEntrySchema } from '@/shared/data/types/file';

import type { FileViewerSource } from '../../fileViewerSource';
import { useSaveFileToLibrary } from '../useSaveFileToLibrary';

const mockTrigger = jest.fn();
const mockUseMutation = jest.fn((..._args: unknown[]) => ({
  isLoading: false,
  trigger: mockTrigger,
}));
const mockToastShow = jest.fn();
const mockWarn = jest.fn();

jest.mock('@/frontend/data', () => ({
  useMutation: (...args: unknown[]) => mockUseMutation(...args),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: { withContext: () => ({ warn: (...args: unknown[]) => mockWarn(...args) }) },
}));

const entryId = '00000000-0000-7000-8000-000000000001';
const conversationOnlyFile: FileViewerSource = {
  kind: 'managed',
  entry: FileEntrySchema.parse({
    createdAt: 1,
    filename: 'chart.png',
    id: entryId,
    isConversationOnly: true,
    mediaType: 'image/png',
    provenance: 'imported',
    size: 64,
    updatedAt: 1,
  }),
  uri: 'file:///documents/Data/Files/chart.png',
};
const libraryFile: FileViewerSource = {
  kind: 'managed',
  entry: FileEntrySchema.parse({
    createdAt: 1,
    filename: 'saved.png',
    id: entryId,
    mediaType: 'image/png',
    provenance: 'imported',
    size: 64,
    updatedAt: 1,
  }),
  uri: 'file:///documents/Data/Files/saved.png',
};
const temporaryFile: FileViewerSource = {
  kind: 'temporary',
  entry: {
    filename: 'preview.png',
    id: entryId,
    mediaType: 'image/png',
    provenance: 'unknown',
    size: 64,
    updatedAt: 1,
  },
  uri: 'file:///cache/preview.png',
};

let current: ReturnType<typeof useSaveFileToLibrary>;
let renderer: ReactTestRenderer;

function Probe({ file }: { file: FileViewerSource }) {
  const result = useSaveFileToLibrary(file);
  useEffect(() => {
    current = result;
  }, [result]);
  return null;
}

function mount(file: FileViewerSource) {
  act(() => {
    renderer = create(<Probe file={file} />);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUseMutation.mockImplementation(() => ({
    isLoading: false,
    trigger: mockTrigger,
  }));
});

afterEach(() => {
  act(() => renderer?.unmount());
});

it('enables save only for conversation-only managed files', () => {
  mount(conversationOnlyFile);
  expect(current.canSave).toBe(true);

  act(() => renderer.update(<Probe file={libraryFile} />));
  expect(current.canSave).toBe(false);

  act(() => renderer.update(<Probe file={temporaryFile} />));
  expect(current.canSave).toBe(false);
});

it('promotes a conversation-only file and refreshes the library and entry queries', async () => {
  mockTrigger.mockResolvedValueOnce({ id: entryId });
  mount(conversationOnlyFile);

  const mutationCall = mockUseMutation.mock.calls[0] as unknown as [
    string,
    string,
    { refresh: (context: { args: { params: { id: string } } }) => string[] },
  ];
  expect(mutationCall[0]).toBe('POST');
  expect(mutationCall[1]).toBe('/files/entries/:id/save-to-library');
  expect(mutationCall[2].refresh({ args: { params: { id: entryId } } })).toEqual([
    '/files/library',
    `/files/entries/${entryId}`,
  ]);

  await act(async () => {
    await current.save();
  });

  expect(mockTrigger).toHaveBeenCalledWith({ params: { id: entryId }, body: {} });
  expect(mockToastShow).toHaveBeenCalledWith({
    label: 'sharing.savedToLibrary',
    variant: 'success',
  });
});

it('shows a danger toast on failure and ignores overlapping save calls', async () => {
  let resolvePending!: () => void;
  const pending = new Promise<void>((resolve) => {
    resolvePending = resolve;
  });
  mockTrigger.mockReturnValueOnce(pending);
  mount(conversationOnlyFile);

  const first = current.save();
  const second = current.save();
  expect(mockTrigger).toHaveBeenCalledTimes(1);

  resolvePending();
  await act(async () => {
    await Promise.all([first, second]);
  });

  const error = new Error('write failed');
  mockTrigger.mockRejectedValueOnce(error);
  await act(async () => {
    await current.save();
  });

  expect(mockWarn).toHaveBeenCalledWith('Failed to save file to library', error, {
    fileEntryId: entryId,
  });
  expect(mockToastShow).toHaveBeenCalledWith({
    label: 'library.actionFailed',
    variant: 'danger',
  });
});
