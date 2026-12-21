import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import {
  AVATAR_MOTION_MAX_PACKAGE_BYTES,
  AvatarMotionManifestSchema,
  type AvatarMotionManifest,
} from './container';

const ALLOWED_ARCHIVE_ENTRIES = new Set(['manifest.json', 'poster.webp', 'atlas.webp']);

export type DecodedAvatarArchive = {
  manifest: AvatarMotionManifest;
  posterBytes: Uint8Array;
  atlasBytes: Uint8Array;
};

/**
 * Encodes a `.cavatar` archive using ZIP store mode (`level: 0`) because the WebP
 * media payloads are already compressed and store mode decodes instantaneously on mobile.
 */
export function encodeAvatarArchive(input: {
  manifest: AvatarMotionManifest;
  posterBytes: Uint8Array;
  atlasBytes: Uint8Array;
}): Uint8Array {
  const validated = AvatarMotionManifestSchema.parse(input.manifest);
  if (input.posterBytes.byteLength === 0 || input.atlasBytes.byteLength === 0) {
    throw new Error('Avatar archive requires non-empty poster.webp and atlas.webp payloads.');
  }

  const archive = zipSync(
    {
      'manifest.json': [strToU8(`${JSON.stringify(validated, null, 2)}\n`), { level: 0 }],
      'poster.webp': [input.posterBytes, { level: 0 }],
      'atlas.webp': [input.atlasBytes, { level: 0 }],
    },
    { level: 0 },
  );

  if (archive.byteLength > AVATAR_MOTION_MAX_PACKAGE_BYTES) {
    throw new Error(
      `Avatar archive exceeds maximum size (${archive.byteLength} > ${AVATAR_MOTION_MAX_PACKAGE_BYTES} bytes).`,
    );
  }
  return archive;
}

/**
 * Strictly decodes and validates a `.cavatar` archive, rejecting unexpected paths,
 * path traversal, oversized inputs, or malformed manifests.
 */
export function decodeAvatarArchive(bytes: Uint8Array): DecodedAvatarArchive {
  if (bytes.byteLength === 0 || bytes.byteLength > AVATAR_MOTION_MAX_PACKAGE_BYTES) {
    throw new Error('Invalid or oversized .cavatar archive.');
  }

  const entries = unzipSync(bytes);
  for (const name of Object.keys(entries)) {
    if (!ALLOWED_ARCHIVE_ENTRIES.has(name)) {
      throw new Error(`Unexpected entry in .cavatar archive: ${name}`);
    }
  }

  const manifestBytes = entries['manifest.json'];
  const posterBytes = entries['poster.webp'];
  const atlasBytes = entries['atlas.webp'];
  if (!manifestBytes || !posterBytes || !atlasBytes) {
    throw new Error(
      '.cavatar archive is missing required manifest.json, poster.webp, or atlas.webp.',
    );
  }
  if (posterBytes.byteLength === 0 || atlasBytes.byteLength === 0) {
    throw new Error('.cavatar archive contains empty image assets.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw new Error('.cavatar manifest.json is not valid JSON.');
  }

  const manifest = AvatarMotionManifestSchema.parse(parsedJson);
  return { manifest, posterBytes, atlasBytes };
}

/**
 * Rewrites `motionPreset` and/or `frameStyle` inside an existing `.cavatar` archive
 * without re-decoding or re-encoding WebP media payloads.
 */
export function updateAvatarArchiveManifest(
  archiveBytes: Uint8Array,
  patch: Partial<Pick<AvatarMotionManifest, 'motionPreset' | 'frameStyle'>>,
): { archiveBytes: Uint8Array; manifest: AvatarMotionManifest } {
  const decoded = decodeAvatarArchive(archiveBytes);
  const manifest: AvatarMotionManifest = {
    ...decoded.manifest,
    motionPreset: patch.motionPreset ?? decoded.manifest.motionPreset,
    frameStyle: decoded.manifest.hasTransparency
      ? (patch.frameStyle ?? decoded.manifest.frameStyle)
      : 'circle',
  };
  return {
    archiveBytes: encodeAvatarArchive({
      manifest,
      posterBytes: decoded.posterBytes,
      atlasBytes: decoded.atlasBytes,
    }),
    manifest,
  };
}
