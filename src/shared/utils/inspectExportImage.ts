export const MAX_EXPORT_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_EXPORT_IMAGE_EDGE = 8192;
export const MAX_EXPORT_IMAGE_PIXELS = 16_000_000;

export type ExportImageMetadata = {
  width: number;
  height: number;
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
};

/**
 * Inspect headers before any native decoder sees the source; only still PNG, JPEG,
 * and WebP images with valid container framing are admitted.
 */
export function inspectImage(bytes: Uint8Array): ExportImageMetadata {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length >= 33 &&
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(8) === 13 &&
    view.getUint32(12) === 0x49484452
  ) {
    let position = 8;
    let hasEnd = false;
    while (position + 12 <= bytes.length) {
      const size = view.getUint32(position);
      const kind = view.getUint32(position + 4);
      if (
        position + size + 12 > bytes.length ||
        kind === 0x6163544c ||
        (position !== 8 && kind === 0x49484452)
      )
        throw new Error('Invalid or animated PNG');
      if (kind === 0x49454e44) {
        hasEnd = true;
        break;
      }
      position += size + 12;
    }
    if (!hasEnd) throw new Error('Incomplete PNG');
    return { width: view.getUint32(16), height: view.getUint32(20), mediaType: 'image/png' };
  }
  if (bytes.length >= 4 && view.getUint16(0) === 0xffd8) {
    let position = 2;
    while (position + 4 <= bytes.length) {
      if (bytes[position++] !== 0xff) break;
      while (bytes[position] === 0xff) position++;
      const marker = bytes[position++];
      if (marker === 0xd9 || marker === 0xda) break;
      const size = view.getUint16(position);
      if (size < 2 || position + size > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && size >= 8) {
        return {
          height: view.getUint16(position + 3),
          width: view.getUint16(position + 5),
          mediaType: 'image/jpeg',
        };
      }
      position += size;
    }
  }
  if (bytes.length >= 20 && view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250) {
    return inspectWebp(bytes, view);
  }
  throw new Error('Unsupported image');
}

/** Validate byte size, still-image headers, and decode dimensions before native decoding. */
export function assertValidExportImage(bytes: Uint8Array): ExportImageMetadata {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_EXPORT_IMAGE_BYTES)
    throw new Error('Image exceeds the export byte limit');
  const metadata = inspectImage(bytes);
  if (
    metadata.width < 1 ||
    metadata.height < 1 ||
    metadata.width > MAX_EXPORT_IMAGE_EDGE ||
    metadata.height > MAX_EXPORT_IMAGE_EDGE ||
    metadata.width * metadata.height > MAX_EXPORT_IMAGE_PIXELS
  )
    throw new Error('Invalid or oversized image dimensions');
  return metadata;
}

function inspectWebp(bytes: Uint8Array, view: DataView): ExportImageMetadata {
  const riffSize = view.getUint32(4, true);
  const riffEnd = 8 + riffSize;
  if (riffSize < 12 || riffEnd > bytes.length) throw new Error('Incomplete WebP');
  const chunkId = view.getUint32(12);
  const chunkSize = view.getUint32(16, true);
  const payloadEnd = 20 + chunkSize;
  const paddedEnd = payloadEnd + (chunkSize & 1);
  if (
    payloadEnd > riffEnd ||
    paddedEnd > riffEnd ||
    ((chunkSize & 1) === 1 && bytes[payloadEnd] !== 0)
  )
    throw new Error('Incomplete WebP');
  if (chunkId === 0x56503820) {
    if (paddedEnd !== riffEnd) throw new Error('Invalid WebP');
    return inspectVp8Chunk(bytes, view, 20, chunkSize);
  }
  if (chunkId === 0x5650384c) {
    if (paddedEnd !== riffEnd) throw new Error('Invalid WebP');
    return inspectVp8lChunk(bytes, view, 20, chunkSize);
  }
  if (chunkId === 0x56503858) {
    if (
      chunkSize !== 10 ||
      (bytes[20] & 0x02) !== 0 ||
      (bytes[20] & 0xc1) !== 0 ||
      bytes[21] !== 0 ||
      bytes[22] !== 0 ||
      bytes[23] !== 0
    )
      throw new Error('Invalid or animated WebP');
    const canvasWidth = (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1;
    const canvasHeight = (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1;
    let position = 30;
    let image: ExportImageMetadata | undefined;
    let hasAlphaChunk = false;
    while (position < riffEnd) {
      if (position + 8 > riffEnd) throw new Error('Incomplete WebP');
      const subId = view.getUint32(position);
      const subSize = view.getUint32(position + 4, true);
      const subPayload = position + 8;
      const subPayloadEnd = subPayload + subSize;
      const subPaddedEnd = subPayloadEnd + (subSize & 1);
      if (
        subPayloadEnd > riffEnd ||
        subPaddedEnd > riffEnd ||
        ((subSize & 1) === 1 && bytes[subPayloadEnd] !== 0)
      )
        throw new Error('Incomplete WebP');
      if (subId === 0x414e494d || subId === 0x414e4d46) throw new Error('Animated WebP');
      if (subId === 0x414c5048) {
        if (subSize === 0 || hasAlphaChunk || image) throw new Error('Invalid WebP');
        hasAlphaChunk = true;
      } else if (subId === 0x56503820) {
        if (image) throw new Error('Invalid WebP');
        image = inspectVp8Chunk(bytes, view, subPayload, subSize);
      } else if (subId === 0x5650384c) {
        if (image || hasAlphaChunk) throw new Error('Invalid WebP');
        image = inspectVp8lChunk(bytes, view, subPayload, subSize);
      }
      position = subPaddedEnd;
    }
    if (!image || image.width !== canvasWidth || image.height !== canvasHeight)
      throw new Error('Invalid WebP');
    return image;
  }
  throw new Error('Unsupported WebP');
}

function inspectVp8Chunk(
  bytes: Uint8Array,
  view: DataView,
  offset: number,
  size: number,
): ExportImageMetadata {
  if (size < 10) throw new Error('Invalid WebP');
  const frameTag = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
  const isKeyFrame = (frameTag & 0x01) === 0;
  const version = (frameTag >>> 1) & 0x07;
  const showFrame = (frameTag >>> 4) & 0x01;
  const firstPartitionSize = frameTag >>> 5;
  if (
    !isKeyFrame ||
    version > 3 ||
    showFrame !== 1 ||
    firstPartitionSize === 0 ||
    10 + firstPartitionSize >= size ||
    bytes[offset + 3] !== 0x9d ||
    bytes[offset + 4] !== 0x01 ||
    bytes[offset + 5] !== 0x2a
  )
    throw new Error('Invalid WebP');
  const width = view.getUint16(offset + 6, true) & 0x3fff;
  const height = view.getUint16(offset + 8, true) & 0x3fff;
  if (width < 1 || height < 1) throw new Error('Invalid WebP');
  return { width, height, mediaType: 'image/webp' };
}

function inspectVp8lChunk(
  bytes: Uint8Array,
  view: DataView,
  offset: number,
  size: number,
): ExportImageMetadata {
  if (size <= 5 || bytes[offset] !== 0x2f) throw new Error('Invalid WebP');
  const bits = view.getUint32(offset + 1, true);
  const version = (bits >>> 29) & 0x07;
  if (version !== 0) throw new Error('Invalid WebP');
  return {
    width: (bits & 0x3fff) + 1,
    height: ((bits >>> 14) & 0x3fff) + 1,
    mediaType: 'image/webp',
  };
}
