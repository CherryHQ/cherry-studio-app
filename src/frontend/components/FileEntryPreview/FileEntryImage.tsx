import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { Pressable } from 'react-native-gesture-handler';

import { queryKeys, useBackendModule } from '@/frontend/data';
import type { ResolvedFile } from '@/shared/contracts/file';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { useOpenFileEntry } from './hooks/useOpenFileEntry';
import { PreviewImage } from './PreviewImage';

const logger = loggerService.withContext('FileEntryImage');

/** A generated image is the deliverable, so its whole surface is visible in chat. */
export function FileEntryImage({
  entry,
  initialAspectRatio,
  uri,
}: ResolvedFile & { initialAspectRatio?: number }) {
  const { t } = useTranslation();
  const file = useBackendModule('file');
  const { openFileEntry } = useOpenFileEntry();
  const [aspectRatio, setAspectRatio] = useState(initialAspectRatio ?? 1);
  const preview = useQuery({
    networkMode: 'always',
    queryFn: async () => ({ entry, uri, previewUri: await file.generatePreviewUri(entry) }),
    queryKey: queryKeys.files.previewUri(entry),
    retry: false,
    staleTime: Infinity,
  });
  const isUnreadable = !preview.isPending && (preview.isError || !preview.data?.previewUri);

  return (
    <Pressable
      accessibilityLabel={entry.filename}
      accessibilityRole="button"
      onPress={() => openFileEntry({ entry, uri })}
    >
      <View className="w-full overflow-hidden rounded-xl bg-secondary" style={{ aspectRatio }}>
        {isUnreadable ? (
          <View className="flex-1 items-center justify-center gap-2 p-4">
            <Text className="text-base text-foreground">{entry.filename}</Text>
            <Text className="text-sm text-muted-foreground">{t('fileViewer.previewFailed')}</Text>
          </View>
        ) : (
          <PreviewImage
            key={preview.data?.previewUri ?? uri}
            label={entry.filename}
            accessible={false}
            className="size-full"
            contentFit="contain"
            onError={(event) => {
              logger.warn('Failed to render file entry image', {
                entryId: entry.id,
                error: event.error,
                mediaType: entry.mediaType,
                provenance: entry.provenance,
              });
            }}
            onLoad={({ source }) => {
              if (source.width > 0 && source.height > 0) {
                setAspectRatio(Math.max(source.width / source.height, 0.8));
              }
            }}
            source={preview.data?.previewUri}
          />
        )}
      </View>
    </Pressable>
  );
}
