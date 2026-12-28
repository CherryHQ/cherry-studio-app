import type { NshPartBinding, NshTranscriptPart } from '@cherrystudio/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Asset } from 'expo-asset';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NshArtwork } from '../NshArtwork';

const mockWebp = 'UklGRhwAAABXRUJQVlA4TA8AAAAvAYAAAAcQ/Y/+ByKi/wEA';
jest.mock('@cherrystudio/ui/utils', () => ({ useProductColorScheme: () => 'light' }));
jest.mock('@/frontend/hooks/useProviderAvatar', () => ({ useProviderAvatar: () => undefined }));
jest.mock('@/frontend/utils/modelIcons', () => ({
  resolveModelIconSources: () => ({
    iconSource: { light: 27, dark: 28 },
    isProviderFallback: false,
  }),
}));
jest.mock('expo-asset', () => ({
  Asset: { loadAsync: jest.fn(async () => [{ localUri: 'file:///private/model.webp' }]) },
}));
jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    size = 36;
    bytes = async () => Uint8Array.from(Buffer.from(mockWebp, 'base64'));
  },
}));
jest.mock('expo-image-manipulator', () => ({}));

test('visible replies share the same avatar artwork and release their display data when recycled', async () => {
  const client = new QueryClient();
  const slots = new Map<string, NshTranscriptPart>();
  const bind: NshPartBinding = (id, key, part) => {
    slots.set(id + key, part);
    return () => {
      slots.delete(id + key);
    };
  };
  let tree: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      tree = create(
        <QueryClientProvider client={client}>
          {['a', 'b'].map((id) => (
            <NshArtwork
              id={id}
              key={id}
              bind={bind}
              presentation={{ name: 'Cherry', avatar: 'cherry-ip:whale:cobalt' }}
              model={{
                id: 'qwen::qwen3-max',
                modelId: 'qwen3-max',
                name: 'Qwen3 Max',
                providerId: 'qwen',
              }}
            />
          ))}
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(tree!.toJSON()).toBeNull();
    expect(Asset.loadAsync).toHaveBeenCalledTimes(1);
    expect(Asset.loadAsync).toHaveBeenCalledWith([27]);
    for (const id of ['a', 'b']) {
      expect(slots.get(id + 'author')?.thumbnail).toMatch(/^data:image\/svg\+xml;base64,/);
      expect(slots.get(id + 'model')?.thumbnail).toBe('data:image/webp;base64,' + mockWebp);
    }
    expect(JSON.stringify([...slots.values()])).not.toContain('file://');
  } finally {
    act(() => tree?.unmount());
    client.clear();
  }
  expect(slots.size).toBe(0);
});
