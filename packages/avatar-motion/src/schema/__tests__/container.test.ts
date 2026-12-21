import {
  AVATAR_MOTION_STORAGE_PREFIX,
  AvatarMotionManifestSchema,
  isAvatarMotionAvatar,
  isAvatarMotionStoredName,
  parseAvatarMotionStoredName,
  tagAvatarMotionAvatar,
} from '../container';

describe('avatar-motion container schema', () => {
  const validName =
    '123e4567-e89b-12d3-a456-426614174000.987fcdeb-51a2-43d7-b890-123456789abc.cavatar';

  it('tags and parses valid managed motion avatar references', () => {
    const tagged = tagAvatarMotionAvatar(validName);
    expect(tagged).toBe(`${AVATAR_MOTION_STORAGE_PREFIX}${validName}`);
    expect(isAvatarMotionStoredName(validName)).toBe(true);
    expect(isAvatarMotionAvatar(tagged)).toBe(true);
    expect(parseAvatarMotionStoredName(tagged)).toBe(validName);
  });

  it('rejects path traversal and non-matching avatar values', () => {
    expect(
      parseAvatarMotionStoredName(`${AVATAR_MOTION_STORAGE_PREFIX}../escape.cavatar`),
    ).toBeUndefined();
    expect(parseAvatarMotionStoredName('agent-avatar-file:abc.webp')).toBeUndefined();
    expect(parseAvatarMotionStoredName('cherry-ip:mochi')).toBeUndefined();
    expect(isAvatarMotionAvatar(null)).toBe(false);
  });

  it('validates a well-formed v1 manifest and rejects oversized atlas dimensions', () => {
    const valid = AvatarMotionManifestSchema.parse({
      version: 1,
      kind: 'state-sheet',
      frameStyle: 'bare',
      motionPreset: 'lively',
      hasTransparency: true,
      atlasSize: { width: 512, height: 512 },
      posterFile: 'poster.webp',
      atlasFile: 'atlas.webp',
      frames: [
        { role: 'idle', src: { x: 0, y: 0, w: 256, h: 256 }, anchor: { x: 0, y: 0 } },
        { role: 'happy_blink', src: { x: 256, y: 0, w: 256, h: 256 }, anchor: { x: 0, y: 0 } },
        { role: 'thinking', src: { x: 0, y: 256, w: 256, h: 256 }, anchor: { x: 0, y: 0 } },
        { role: 'active', src: { x: 256, y: 256, w: 256, h: 256 }, anchor: { x: 0, y: 0 } },
      ],
      provenance: {
        modelId: 'google/gemini-nano-banana-3',
        createdAt: '2026-12-17T10:00:00.000Z',
      },
    });
    expect(valid.frames).toHaveLength(4);

    expect(() =>
      AvatarMotionManifestSchema.parse({
        ...valid,
        atlasSize: { width: 4096, height: 4096 },
      }),
    ).toThrow();
  });
});
