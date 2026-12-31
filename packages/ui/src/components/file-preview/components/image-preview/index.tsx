import type { FilePreviewFile } from '@ui/components/file-preview/file-preview.types';
import { Image } from '@ui/components/image';

export function ImagePreview({ file }: { file: FilePreviewFile }) {
  return (
    <Image
      cachePolicy="memory-disk"
      className="absolute inset-0 bg-secondary"
      contentFit="cover"
      recyclingKey={`${file.id}:${file.revision}`}
      source={file.previewUri ?? file.uri}
    />
  );
}
