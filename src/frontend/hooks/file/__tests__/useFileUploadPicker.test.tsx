import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  type FileUploadSelection,
  type PhotoUploadSelection,
  useFileUploadPicker,
  usePhotoUploadPicker,
} from '../useFileUploadPicker';

const mockGetDocument = jest.fn();
const mockLaunchImageLibrary = jest.fn();
let pickFiles: ReturnType<typeof useFileUploadPicker> | undefined;
let pickPhotos: ReturnType<typeof usePhotoUploadPicker> | undefined;
let renderer: ReactTestRenderer | undefined;

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: (...args: unknown[]) => mockGetDocument(...args),
}));

jest.mock('expo-image-picker', () => ({
  UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchImageLibrary(...args),
}));

describe('useFileUploadPicker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    pickFiles = undefined;
    pickPhotos = undefined;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('opens the shared multi-file picker and normalizes its selections', async () => {
    mockGetDocument.mockResolvedValue({
      assets: [
        {
          lastModified: 1_757_241_600_000,
          mimeType: 'application/pdf',
          name: 'notes.pdf',
          size: 512,
          uri: 'file:///source/notes.pdf',
        },
        {
          lastModified: 1_757_241_600_001,
          name: 'plain.txt',
          uri: 'file:///source/plain.txt',
        },
      ],
      canceled: false,
    });
    renderHook();

    let selections: FileUploadSelection[] | undefined;
    await act(async () => {
      selections = await getFilePicker()();
    });

    expect(mockGetDocument).toHaveBeenCalledWith({
      copyToCacheDirectory: true,
      multiple: true,
      type: '*/*',
    });
    expect(selections).toEqual([
      {
        mediaType: 'application/pdf',
        name: 'notes.pdf',
        size: 512,
        uri: 'file:///source/notes.pdf',
      },
      {
        name: 'plain.txt',
        uri: 'file:///source/plain.txt',
      },
    ]);
  });

  it('returns no selections when the system picker is cancelled', async () => {
    mockGetDocument.mockResolvedValue({ canceled: true });
    renderHook();

    let selections: FileUploadSelection[] | undefined;
    await act(async () => {
      selections = await getFilePicker()();
    });

    expect(selections).toEqual([]);
  });

  it('opens the shared multi-photo picker and normalizes photo metadata', async () => {
    mockLaunchImageLibrary.mockResolvedValue({
      assets: [
        {
          assetId: 'asset-1',
          fileName: 'IMG_001.HEIC',
          fileSize: 2048,
          mimeType: 'image/heic',
          uri: 'file:///cache/ImagePicker/1.heic',
        },
        {
          fileName: null,
          mimeType: null,
          uri: 'file:///cache/ImagePicker/2.jpg',
        },
      ],
      canceled: false,
    });
    renderHook();

    let selections: PhotoUploadSelection[] | undefined;
    await act(async () => {
      selections = await getPhotoPicker()();
    });

    expect(mockLaunchImageLibrary).toHaveBeenCalledWith({
      allowsMultipleSelection: true,
      mediaTypes: ['images'],
      orderedSelection: true,
      preferredAssetRepresentationMode: 'compatible',
      quality: 1,
    });
    expect(selections).toEqual([
      {
        id: 'asset-1',
        mediaType: 'image/heic',
        name: 'IMG_001.HEIC',
        size: 2048,
        uri: 'file:///cache/ImagePicker/1.heic',
      },
      {
        id: 'file:///cache/ImagePicker/2.jpg',
        name: 'Image',
        uri: 'file:///cache/ImagePicker/2.jpg',
      },
    ]);
  });

  it('returns no photos when the photo picker is cancelled', async () => {
    mockLaunchImageLibrary.mockResolvedValue({ canceled: true });
    renderHook();

    let selections: PhotoUploadSelection[] | undefined;
    await act(async () => {
      selections = await getPhotoPicker()();
    });

    expect(selections).toEqual([]);
  });
});

function Probe() {
  const filePicker = useFileUploadPicker();
  const photoPicker = usePhotoUploadPicker();

  useEffect(() => {
    pickFiles = filePicker;
    pickPhotos = photoPicker;
  }, [filePicker, photoPicker]);

  return null;
}

function renderHook() {
  act(() => {
    renderer = create(<Probe />);
  });
}

function getFilePicker() {
  if (!pickFiles) {
    throw new Error('File upload picker did not mount');
  }

  return pickFiles;
}

function getPhotoPicker() {
  if (!pickPhotos) {
    throw new Error('Photo upload picker did not mount');
  }

  return pickPhotos;
}
