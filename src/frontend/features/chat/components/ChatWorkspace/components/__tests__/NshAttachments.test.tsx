import type { NshPartBinding } from '@cherrystudio/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { FileEntryId } from '@/shared/data/types/file';

import type { NshAttachment } from '../../utils/nshRows';
import { NshAttachments } from '../NshAttachments';

const mockOpen = jest.fn();
const mockRemoteOpen = jest.fn();
const mockRead = jest.fn(async (_uri: string) => 'thumbnail');
const mockRemove = jest.fn();
const mockManipulate = jest.fn((_uri: string) => ({
  release: jest.fn(),
  renderAsync: async () => ({
    release: jest.fn(),
    saveAsync: async () => ({ uri: 'file:///tmp/small.webp', base64: 'scaled' }),
  }),
}));
jest.mock('expo-file-system', () => ({
  File: class {
    readonly uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    exists = true;
    delete = () => mockRemove(this.uri);
    base64 = () => mockRead(this.uri);
  },
}));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { WEBP: 'webp' },
  ImageManipulator: { manipulate: (uri: string) => mockManipulate(uri) },
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  fileEntryExtensionLabel: jest.requireActual(
    '@/frontend/components/FileEntryPreview/utils/fileEntryPresentation',
  ).fileEntryExtensionLabel,
  useResolvedFile: (id: string) => ({
    data: {
      entry: { id, filename: id, mediaType: id.endsWith('png') ? 'image/png' : 'application/pdf' },
      uri: 'file:///private/' + id,
    },
  }),
  useImagePreview: () => ({ data: { previewUri: 'file:///cache/small.webp' } }),
  useOpenFileEntry: () => ({ openFileEntry: mockOpen }),
  fileEntryPreviewKind: ({ mediaType }: { mediaType: string }) =>
    mediaType.startsWith('image') ? 'image' : 'document',
}));
jest.mock('@/frontend/components/Message', () => ({ useFileTransfer: () => ({}) }));
jest.mock('../../../ConversationMessageContent', () => ({
  useConversationAttachment: () => ({
    kind: 'image',
    file: { uri: 'file:///remote/download.png' },
    result: { isSuccess: true },
    opened: false,
    setOpened: mockRemoteOpen,
  }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

test('only previews enter NSH while full files stay with their original viewers', async () => {
  const client = new QueryClient();
  const bindings = new Map<string, Parameters<NshPartBinding>>();
  const bind: NshPartBinding = (...args) => {
    bindings.set(args[1], args);
    return () => {
      bindings.delete(args[1]);
    };
  };
  const attachments: NshAttachment[] = [
    { name: 'photo.png', entryId: 'photo.png' as FileEntryId },
    { name: 'notes.pdf', entryId: 'notes.pdf' as FileEntryId },
    {
      name: 'remote.png',
      remote: {
        name: 'remote.png',
        key: 'peer-image',
        resource: { kind: 'deferred', key: 'private-id', read: jest.fn() },
      },
    },
  ];
  let tree!: ReactTestRenderer;
  try {
    await act(async () => {
      tree = create(
        <QueryClientProvider client={client}>
          <NshAttachments id="q" bind={bind} attachments={attachments} />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(tree.toJSON()).toBeNull();
    expect(mockRead.mock.calls).toEqual([['file:///cache/small.webp']]);
    expect(mockManipulate).toHaveBeenCalledWith('file:///remote/download.png');
    expect(mockRemove).toHaveBeenCalledWith('file:///tmp/small.webp');
    expect(bindings.get('file:0')?.[2].thumbnail).toBe('data:image/webp;base64,thumbnail');
    expect(bindings.get('file:1')?.[2].thumbnail).toBeUndefined();
    expect(bindings.get('file:1')?.[2].extension).toBe('PDF');
    expect(bindings.get('file:2')?.[2].thumbnail).toBe('data:image/webp;base64,scaled');
    expect(JSON.stringify([...bindings.values()])).not.toMatch(/file:\/\/|private-id/);
    // Thumbnails may finish in either order. The displayed slot determines the tap.
    for (const slot of ['file:0', 'file:1', 'file:2']) bindings.get(slot)![3]?.();
    expect(mockOpen.mock.calls.map(([file]) => file.uri)).toEqual([
      'file:///private/photo.png',
      'file:///private/notes.pdf',
    ]);
    expect(mockRemoteOpen).toHaveBeenCalledWith(true);
  } finally {
    act(() => tree?.unmount());
    client.clear();
  }
  expect(bindings.size).toBe(0);
});
