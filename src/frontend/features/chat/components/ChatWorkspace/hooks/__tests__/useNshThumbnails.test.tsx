import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { MessageListItem } from '@/frontend/components/Message';
import { fileQueryKeys } from '@/frontend/data/queryKeys/files';

import { useNshThumbnails } from '../useNshThumbnails';

const id = '00000000-0000-7000-8000-000000000001';
const original = 'file:///managed/photo.jpg';
const preview = 'file:///cache/thumb.webp';
const mockGet = jest.fn();
const mockPreview = jest.fn();
const mockRead = jest.fn();
jest.mock('@/frontend/data', () => ({
  queryKeys: { files: jest.requireActual('@/frontend/data/queryKeys/files').fileQueryKeys },
  useApiClient: () => ({ get: mockGet }),
  useBackendModule: () => ({ getUri: async () => original, generatePreviewUri: mockPreview }),
}));
jest.mock('expo-file-system', () => ({
  ...jest.requireActual('expo-file-system'),
  File: class File {
    readonly uri: string;
    constructor(path: string) {
      this.uri = path;
    }
    base64() {
      return mockRead(this.uri);
    }
  },
}));

function attachment(entryId: string) {
  return {
    type: 'file' as const,
    url: 'file:///untrusted',
    mediaType: 'image/jpeg',
    providerMetadata: { cherry: { fileEntryId: entryId } },
  };
}
const messages: MessageListItem[] = [
  {
    id: 'visible',
    role: 'user',
    status: 'success',
    data: { parts: [attachment(id), attachment(id), attachment('../invalid')] },
  },
  {
    id: 'hidden',
    role: 'assistant',
    status: 'success',
    data: { parts: [attachment('00000000-0000-7000-8000-000000000002')] },
  },
];

test('fetches only visible managed previews, shares repeated files and never transfers original image data', async () => {
  jest.useFakeTimers();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  mockGet.mockResolvedValue({ id, mediaType: 'image/jpeg' });
  mockPreview.mockResolvedValue(preview);
  mockRead.mockResolvedValue('dGVzdA==');
  let snapshot: Record<string, string> = {};
  function Probe({ visible }: { visible: string[] }) {
    snapshot = useNshThumbnails(messages, visible);
    return null;
  }
  const tree = (rows: string[]) => (
    <QueryClientProvider client={client}>
      <Probe visible={rows} />
    </QueryClientProvider>
  );
  let renderer!: ReactTestRenderer;
  const flush = async () => {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
  };
  const invalidate = async () => {
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['files', id] });
    });
    await flush();
  };
  try {
    await act(async () => {
      renderer = create(tree([]));
    });
    expect(mockGet).not.toHaveBeenCalled();
    await act(async () => renderer.update(tree(['visible'])));
    await flush();
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith(
      `/files/entries/${id}`,
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(mockRead.mock.calls).toEqual([[preview]]);
    expect(snapshot).toEqual({ [id]: 'data:image/webp;base64,dGVzdA==' });
    mockPreview.mockResolvedValue(original);
    await invalidate();
    expect(snapshot).toEqual({});
    expect(mockRead).toHaveBeenCalledTimes(1);
    mockPreview.mockResolvedValue(preview);
    await invalidate();
    expect(snapshot[id]).toBeDefined();
    mockGet.mockRejectedValueOnce(new Error('trashed'));
    await invalidate();
    expect(snapshot).toEqual({});
    await act(async () => renderer.update(tree([])));
    await flush();
    expect(client.getQueryData(fileQueryKeys.transcriptThumbnail(id))).toBeUndefined();
  } finally {
    act(() => renderer?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});
