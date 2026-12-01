import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FileEntrySchema } from '@/shared/data/types/file';

import type { FileViewerSource } from '../../fileViewerSource';
import { useFileImageEdit } from '../useFileImageEdit';

const mockEditImage = jest.fn();
const mockDeleteFile = jest.fn();
const mockToastShow = jest.fn();
const mockClaimRequest = jest.fn();
const mockScheduleFinish = jest.fn();
const mockGetEditRequest = jest.fn();
const mockReplacePreviewImage = jest.fn();
const mockWarn = jest.fn();

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({
    editImage: (...args: unknown[]) => mockEditImage(...args),
    delete: (...args: unknown[]) => mockDeleteFile(...args),
  }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('expo-router/react-navigation', () => ({
  usePreventRemove: jest.fn(),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/frontend/appShell/imagePreview', () => ({
  claimImagePreviewEditRequest: (...args: unknown[]) => mockClaimRequest(...args),
  getImagePreviewEditRequest: (...args: unknown[]) => mockGetEditRequest(...args),
  replacePreviewImage: (...args: unknown[]) => mockReplacePreviewImage(...args),
  scheduleImagePreviewEditFinish: (...args: unknown[]) => mockScheduleFinish(...args),
}));
jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: { withContext: () => ({ warn: (...args: unknown[]) => mockWarn(...args) }) },
}));

const entryId = '00000000-0000-7000-8000-000000000001';
const editedEntryId = '00000000-0000-7000-8000-000000000002';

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
    filename: 'chart.png',
    id: entryId,
    mediaType: 'image/png',
    provenance: 'imported',
    size: 64,
    updatedAt: 1,
  }),
  uri: 'file:///documents/Data/Files/chart.png',
};

const replacementResolvedFile = {
  entry: FileEntrySchema.parse({
    createdAt: 2,
    filename: 'chart-edited.png',
    id: editedEntryId,
    mediaType: 'image/png',
    provenance: 'generated',
    size: 96,
    updatedAt: 2,
  }),
  uri: 'file:///documents/Data/Files/chart-edited.png',
};

let current: ReturnType<typeof useFileImageEdit>;
let renderer: ReactTestRenderer;

function Probe({ file, requestId }: { file: FileViewerSource; requestId?: string }) {
  const result = useFileImageEdit(file, requestId);
  useEffect(() => {
    current = result;
  }, [result]);
  return null;
}

function mount(file: FileViewerSource, requestId?: string) {
  act(() => {
    renderer = create(<Probe file={file} requestId={requestId} />);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(() => {
  act(() => renderer?.unmount());
});

it('tracks updated initialFile props after entry promotion refreshes the viewer source', () => {
  mount(conversationOnlyFile);
  expect(current.file).toBe(conversationOnlyFile);
  expect(current.file.kind === 'managed' ? current.file.entry.isConversationOnly : undefined).toBe(
    true,
  );

  act(() => renderer.update(<Probe file={libraryFile} />));
  expect(current.file).toBe(libraryFile);
  expect(
    current.file.kind === 'managed' ? current.file.entry.isConversationOnly : undefined,
  ).toBeUndefined();
});

it('keeps the locally edited image ahead of initialFile once an edit is saved', async () => {
  const controller = new AbortController();
  mockGetEditRequest.mockReturnValue({ controller });
  mockEditImage.mockResolvedValueOnce(replacementResolvedFile);
  mockReplacePreviewImage.mockReturnValueOnce(true);

  mount(libraryFile, 'edit-req-1');
  expect(current.canEdit).toBe(true);

  act(() => current.start());
  expect(current.isEditing).toBe(true);

  await act(async () => {
    await current.save({
      crop: { x: 0, y: 0, width: 1, height: 1 },
      rotation: 0,
      straighten: 0,
      horizontal: 0,
      vertical: 0,
      flipHorizontal: false,
      flipVertical: false,
    });
  });

  expect(mockEditImage).toHaveBeenCalledTimes(1);
  expect(mockReplacePreviewImage).toHaveBeenCalledWith(
    'edit-req-1',
    entryId,
    replacementResolvedFile,
  );
  expect(current.isEditing).toBe(false);
  expect(current.file).toEqual({ ...replacementResolvedFile, kind: 'managed' });

  act(() => renderer.update(<Probe file={{ ...libraryFile }} requestId="edit-req-1" />));
  expect(current.file).toEqual({ ...replacementResolvedFile, kind: 'managed' });
});
