import { strToU8, zipSync } from 'fflate';

import type { AvatarMotionManifest } from '../../schema';
import { decodeAvatarArchive, encodeAvatarArchive } from '../../schema/archive';

const SAMPLE_MANIFEST: AvatarMotionManifest = {
  version: 1,
  kind: 'single',
  frameStyle: 'bare',
  motionPreset: 'lively',
  hasTransparency: true,
  atlasSize: { width: 512, height: 512 },
  posterFile: 'poster.webp',
  atlasFile: 'atlas.webp',
  frames: [{ role: 'idle', src: { x: 0, y: 0, w: 512, h: 512 }, anchor: { x: 0, y: 0 } }],
  provenance: { createdAt: '2026-12-17T10:00:00.000Z' },
};

describe('avatar archive encode/decode', () => {
  it('round-trips a valid .cavatar archive cleanly', () => {
    const posterBytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
    const atlasBytes = new Uint8Array([82, 73, 70, 70, 9, 8, 7, 6]);
    const archive = encodeAvatarArchive({
      manifest: SAMPLE_MANIFEST,
      posterBytes,
      atlasBytes,
    });

    const decoded = decodeAvatarArchive(archive);
    expect(decoded.manifest).toEqual(SAMPLE_MANIFEST);
    expect(decoded.posterBytes).toEqual(posterBytes);
    expect(decoded.atlasBytes).toEqual(atlasBytes);
  });

  it('rejects archives containing unexpected entries or path traversal', () => {
    const hostile = zipSync({
      'manifest.json': strToU8(JSON.stringify(SAMPLE_MANIFEST)),
      'poster.webp': new Uint8Array([1, 2, 3]),
      'atlas.webp': new Uint8Array([4, 5, 6]),
      '../evil.txt': strToU8('nope'),
    });
    expect(() => decodeAvatarArchive(hostile)).toThrow(/Unexpected entry/);
  });

  it('rejects archives missing required files', () => {
    const incomplete = zipSync({
      'manifest.json': strToU8(JSON.stringify(SAMPLE_MANIFEST)),
      'poster.webp': new Uint8Array([1, 2, 3]),
    });
    expect(() => decodeAvatarArchive(incomplete)).toThrow(/missing required/);
  });
});
