import { byteLength, toByteArray } from 'base64-js';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import type { TemporaryFilePreview } from '@/shared/contracts/file';
import { filenameExtension, MediaTypeSchema, SafeNameSchema } from '@/shared/data/types/file';
import { MAX_IMAGE_ATTACHMENT_BYTES } from '@/shared/utils/fileAttachmentPolicy';
import { generatedImageExtension, imageMediaTypeFromHeader } from '@/shared/utils/imageFileTypes';

function inlineImageSource(url: string) {
  const prefix = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(url);
  if (!prefix || url.length - prefix[0].length > Math.ceil(MAX_IMAGE_ATTACHMENT_BYTES / 3) * 4) {
    throw new Error('Unsupported inline image');
  }
  const data = url.slice(prefix[0].length);
  const remainder = data.length % 4;
  if (
    remainder === 1 ||
    (remainder !== 0 && data.endsWith('=')) ||
    !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)
  ) {
    throw new Error('Invalid inline image encoding');
  }
  const base64 = data.padEnd(Math.ceil(data.length / 4) * 4, '=');
  // Decode just the header here. Native file I/O decodes the full image off the JS thread.
  const headerLength = Math.ceil(128 / 3) * 4;
  const mediaType = imageMediaTypeFromHeader(toByteArray(base64.slice(0, headerLength)));
  const declared = prefix[1].toLowerCase();
  if (!mediaType || mediaType !== (declared === 'image/jpg' ? 'image/jpeg' : declared)) {
    throw new Error('Invalid inline image type');
  }
  return { base64, filename: `image.${generatedImageExtension(mediaType)}`, mediaType };
}

/** Retain an independent cache copy before the originating resource owner can retire. */
export async function prepareTemporaryFilePreview(
  input: { uri: string; filename: string; mediaType?: string } | { imageDataUrl: string },
  signal: AbortSignal,
): Promise<TemporaryFilePreview> {
  signal.throwIfAborted();
  const source = 'imageDataUrl' in input ? inlineImageSource(input.imageDataUrl) : input;
  const filename = SafeNameSchema.parse(source.filename);
  const id = randomUUID();
  const directory = new Directory(Paths.cache, 'FilePreviews', id);
  const release = () => {
    try {
      directory.delete();
    } catch {
      /* Disposable cache only. */
    }
  };
  try {
    directory.create({ intermediates: true });
    const extension = filenameExtension(filename);
    const suffix = extension && /^[a-z0-9]{1,16}$/.test(extension) ? `.${extension}` : '';
    const file = new File(directory, `preview${suffix}`);
    if ('base64' in source) {
      await file.write(source.base64, { encoding: 'base64' });
      if (file.size !== byteLength(source.base64)) throw new Error('Incomplete inline image');
    } else {
      await new File(source.uri).copy(file);
    }
    signal.throwIfAborted();
    const mediaType = MediaTypeSchema.safeParse(source.mediaType);
    return {
      entry: {
        id,
        filename,
        mediaType: mediaType.success ? mediaType.data : 'application/octet-stream',
        size: file.size,
        updatedAt: Date.now(),
        provenance: 'unknown',
      },
      uri: file.uri,
      release,
    };
  } catch (error) {
    release();
    throw error;
  }
}
