import { type ToolImageThumbnailItem, ToolImageThumbnailStrip } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useOpenFileEntry, useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { ImageFullscreenModal } from '@/frontend/components/FullscreenContent';
import type { ResolvedFile } from '@/shared/contracts/file';

import type { ToolImageRef } from './toolImageAttachments';

const MAX_VISIBLE_THUMBNAILS = 3;

type ToolActivityImageStripProps = {
  images: readonly ToolImageRef[];
  testID?: string;
};

/**
 * Trailing thumbnail strip for collapsed tool-activity rows when tool calls read or generate
 * images. Inline-only strips skip file-resolution hooks; managed files open via FileImageViewer.
 */
export function ToolActivityImageStrip({
  images,
  testID = 'tool-image-thumbnail-strip',
}: ToolActivityImageStripProps) {
  if (images.length === 0) return null;

  return images.some((image) => image.kind === 'managed') ? (
    <ManagedToolActivityImageStrip images={images} testID={testID} />
  ) : (
    <ThumbnailStripView images={images} testID={testID} />
  );
}

function ManagedToolActivityImageStrip({
  images,
  testID,
}: {
  images: readonly ToolImageRef[];
  testID: string;
}) {
  const { openFileEntry } = useOpenFileEntry();
  // Resolve up to 3 visible thumbnails + the 1st overflow target with fixed hook slots.
  const resolved0 = useResolvedFile(
    images[0]?.kind === 'managed' ? images[0].fileEntryId : undefined,
  );
  const resolved1 = useResolvedFile(
    images[1]?.kind === 'managed' ? images[1].fileEntryId : undefined,
  );
  const resolved2 = useResolvedFile(
    images[2]?.kind === 'managed' ? images[2].fileEntryId : undefined,
  );
  const resolved3 = useResolvedFile(
    images[3]?.kind === 'managed' ? images[3].fileEntryId : undefined,
  );

  const resolvedFiles = useMemo(
    () => [resolved0.data, resolved1.data, resolved2.data, resolved3.data] as const,
    [resolved0.data, resolved1.data, resolved2.data, resolved3.data],
  );

  return (
    <ThumbnailStripView
      images={images}
      onOpenManaged={openFileEntry}
      resolvedFiles={resolvedFiles}
      testID={testID}
    />
  );
}

function ThumbnailStripView({
  images,
  onOpenManaged,
  resolvedFiles,
  testID,
}: {
  images: readonly ToolImageRef[];
  onOpenManaged?: (file: ResolvedFile) => void;
  resolvedFiles?: readonly (ResolvedFile | null)[];
  testID: string;
}) {
  const { t } = useTranslation();
  const [inlinePreview, setInlinePreview] = useState<{ name: string; uri: string } | null>(null);

  const items = useMemo<ToolImageThumbnailItem[]>(
    () =>
      images.map((image, index) => {
        const resolved =
          resolvedFiles && index < resolvedFiles.length ? resolvedFiles[index] : null;
        const name = resolved?.entry.filename ?? image.name;
        const uri = image.kind === 'inline' ? image.uri : resolved?.uri;
        return {
          accessibilityLabel: t('chat.toolImages.openImage', { name }),
          id: image.id,
          uri,
        };
      }),
    [images, resolvedFiles, t],
  );

  const handlePressItem = useCallback(
    (_item: ToolImageThumbnailItem, index: number) => {
      const target = images[index];
      if (!target) return;
      if (target.kind === 'inline') {
        setInlinePreview({ name: target.name, uri: target.uri });
        return;
      }
      const resolved = resolvedFiles && index < resolvedFiles.length ? resolvedFiles[index] : null;
      if (resolved) onOpenManaged?.(resolved);
    },
    [images, onOpenManaged, resolvedFiles],
  );

  const overflowAccessibilityLabel = useCallback(
    (remaining: number) => t('chat.toolImages.moreImages', { remaining }),
    [t],
  );

  return (
    <>
      <ToolImageThumbnailStrip
        items={items}
        maxVisible={MAX_VISIBLE_THUMBNAILS}
        onPressItem={handlePressItem}
        overflowAccessibilityLabel={overflowAccessibilityLabel}
        testID={testID}
      />
      {inlinePreview ? (
        <ImageFullscreenModal
          onClose={() => setInlinePreview(null)}
          open
          source={inlinePreview.uri}
          title={inlinePreview.name}
        />
      ) : null}
    </>
  );
}
