import type { FilePreviewProps } from '@ui/components/file-preview/file-preview.types';
import { resolvePreviewSize } from '@ui/components/file-preview/preview-size';
import { Skeleton } from '@ui/components/skeleton';
import { ContentStack } from '@ui/layout/content-stack';
import { fileBrowserMetrics } from '@ui/layout/file-browser-metrics';
import { View } from 'react-native';

export type FilePlaceholderProps = Pick<FilePreviewProps, 'variant' | 'size'>;
export type FileAttachmentPlaceholderProps = { aspectRatio?: number };
export type FileListPlaceholderProps = { count: number; testID?: string };

function Tile({ size, variant = 'thumbnail' }: FilePlaceholderProps) {
  const resolvedSize = resolvePreviewSize(size);

  return (
    <Skeleton
      className={variant === 'card' ? 'rounded-4xl' : 'rounded-2xl'}
      style={{
        height: resolvedSize,
        width: resolvedSize,
      }}
    />
  );
}

function Attachment({ aspectRatio }: FileAttachmentPlaceholderProps) {
  return aspectRatio ? (
    <Skeleton className="w-full rounded-xl" style={{ aspectRatio }} />
  ) : (
    <Skeleton className="h-16 w-full rounded-xl" />
  );
}

function Row() {
  return (
    <View className="min-h-18 flex-row items-center gap-4 py-3">
      <Tile size={fileBrowserMetrics.preview} variant="icon" />
      <ContentStack gap="compact" size="remaining">
        <Skeleton className="h-5 w-3/4 rounded-sm" />
        <Skeleton className="h-4 w-2/5 rounded-sm" />
      </ContentStack>
    </View>
  );
}

function List({ count, testID }: FileListPlaceholderProps) {
  return (
    <View testID={testID}>
      {Array.from({ length: count }, (_, index) => (
        <Row key={index} />
      ))}
    </View>
  );
}

export const FilePlaceholder = Object.assign(Tile, { Attachment, List, Row });
