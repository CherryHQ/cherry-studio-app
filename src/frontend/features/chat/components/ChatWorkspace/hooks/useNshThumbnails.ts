import { useQueries } from '@tanstack/react-query';
import { File } from 'expo-file-system';

import type { MessageListItem } from '@/frontend/components/Message';
import { queryKeys, useApiClient, useBackendModule } from '@/frontend/data';

import { managedTranscriptFile } from '../utils/nshRows';

/** Visible image rows share the file service's bounded WebP previews. Keep all URIs in Cherry. */
export function useNshThumbnails(messages: readonly MessageListItem[], visible: readonly string[]) {
  const files = useBackendModule('file');
  const api = useApiClient();
  const entries = new Set<string>();
  for (const id of visible) {
    const message = messages.find((item) => item.id === id);
    for (const part of message?.data.parts ?? []) {
      if (part.type !== 'file' || !part.mediaType.toLowerCase().startsWith('image/')) continue;
      const entryId = managedTranscriptFile(part);
      if (entryId) entries.add(entryId);
    }
  }

  return useQueries({
    queries: Array.from(entries, (id) => ({
      queryKey: queryKeys.files.transcriptThumbnail(id),
      networkMode: 'always' as const,
      gcTime: 0,
      retry: false,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const entry = await api.get(`/files/entries/${id}`, { signal });
        if (!entry || entry.id !== id || !entry.mediaType.toLowerCase().startsWith('image/'))
          return null;
        const [preview, original] = await Promise.all([
          files.generatePreviewUri(entry),
          files.getUri(id),
        ]);
        signal.throwIfAborted();
        // The normal preview can fall back to the original if generation failed, or for SVG.
        if (!preview || !original || preview === original) return null;
        const base64 = await new File(preview).base64();
        return { id, image: `data:image/webp;base64,${base64}` };
      },
    })),
    combine: (results) => {
      const images: Record<string, string> = {};
      for (const { data, isError } of results) {
        if (data && !isError) images[data.id] = data.image;
      }
      return images;
    },
  });
}
