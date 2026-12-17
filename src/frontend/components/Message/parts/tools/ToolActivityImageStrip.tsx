import { type ToolImageThumbnailItem, ToolImageThumbnailStrip } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useOpenFileEntry, useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { ImageFullscreenModal } from '@/frontend/components/FullscreenContent';

import type { ToolImageRef } from './toolImageAttachments';

const MAX_VISIBLE_THUMBNAILS = 3;

type ToolActivityImageStripProps = {
  images: readonly ToolImageRef[];
  testID?: string;
};

/**
 * Trailing thumbnail strip for collapsed tool-activity rows when tool calls read or generate
 * images. Managed files open in the existing full-screen image viewer; inline MCP base64 images
 * open in FullscreenContentViewer without mounting file-resolution hooks.
 */
export function ToolActivityImageStrip({
  images,
  testID = 'tool-image-thumbnail-strip',
}: ToolActivityImageStripProps) {
  if (images.length === 0) return null;

  const hasManaged = images.some((image) => image.kind === 'managed');
  return hasManaged ? (
    <ManagedToolActivityImageStrip images={images} testID={testID} />
  ) : (
    <InlineToolActivityImageStrip
      images={images as readonly Extract<ToolImageRef, { kind: 'inline' }>[]}
      testID={testID}
    />
  );
}

function InlineToolActivityImageStrip({
  images,
  testID,
}: {
  images: readonly Extract<ToolImageRef, { kind: 'inline' }>[];
  testID: string;
}) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<{ name: string; uri: string } | null>(null);

  const items = useMemo<ToolImageThumbnailItem[]>(
    () =>
      images.map((image) => ({
        accessibilityLabel: t('chat.toolImages.openImage', { name: image.name }),
        id: image.id,
        uri: image.uri,
      })),
    [images, t],
  );

  const handlePressItem = useCallback(
    (_item: ToolImageThumbnailItem, index: number) => {
      const target = images[index];
      if (target) setPreview({ name: target.name, uri: target.uri });
    },
    [images],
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
      {preview ? (
        <ImageFullscreenModal
          onClose={() => setPreview(null)}
          open
          source={preview.uri}
          title={preview.name}
        />
      ) : null}
    </>
  );
}

function ManagedToolActivityImageStrip({
  images,
  testID,
}: {
  images: readonly ToolImageRef[];
  testID: string;
}) {
  const { t } = useTranslation();
  const { openFileEntry } = useOpenFileEntry();
  const [inlinePreview, setInlinePreview] = useState<{ name: string; uri: string } | null>(null);

  // Resolve up to 3 visible thumbnails + the 1st overflow target with fixed hook slots.
  const slot0 = images[0]?.kind === 'managed' ? images[0].fileEntryId : undefined;
  const slot1 = images[1]?.kind === 'managed' ? images[1].fileEntryId : undefined;
  const slot2 = images[2]?.kind === 'managed' ? images[2].fileEntryId : undefined;
  const slot3 = images[3]?.kind === 'managed' ? images[3].fileEntryId : undefined;

  const resolved0 = useResolvedFile(slot0);
  const resolved1 = useResolvedFile(slot1);
  const resolved2 = useResolvedFile(slot2);
  const resolved3 = useResolvedFile(slot3);

  const resolvedFiles = useMemo(
    () => [resolved0.data, resolved1.data, resolved2.data, resolved3.data] as const,
    [resolved0.data, resolved1.data, resolved2.data, resolved3.data],
  );

  const items = useMemo<ToolImageThumbnailItem[]>(
    () =>
      images.map((image, index) => {
        const resolved = index < resolvedFiles.length ? resolvedFiles[index] : null;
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
      const resolved = index < resolvedFiles.length ? resolvedFiles[index] : null;
      if (resolved) {
        openFileEntry(resolved);
      }
    },
    [images, openFileEntry, resolvedFiles],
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
