import { AVATAR_MOTION_MEDIA_TYPE } from '@cherrystudio/avatar-motion/schema';
import type { ReactNode } from 'react';

import type { FileEntry } from '@/shared/data/types/file';

import { MotionAvatarArtifactCard } from './MotionAvatarArtifactCard';

export type GeneratedArtifactProps = {
  readonly entry: Pick<FileEntry, 'filename' | 'mediaType'>;
  readonly uri: string;
};

export type GeneratedArtifactDefinition = {
  readonly mediaType: string;
  readonly render: (props: GeneratedArtifactProps) => ReactNode;
};

const GENERATED_ARTIFACTS = {
  [AVATAR_MOTION_MEDIA_TYPE]: {
    mediaType: AVATAR_MOTION_MEDIA_TYPE,
    render: ({ entry, uri }) => <MotionAvatarArtifactCard name={entry.filename} uri={uri} />,
  },
} as const satisfies Record<string, GeneratedArtifactDefinition>;

export function renderGeneratedArtifact(
  entry: Pick<FileEntry, 'filename' | 'mediaType'>,
  uri: string,
): ReactNode | null {
  const mediaType = entry.mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!Object.hasOwn(GENERATED_ARTIFACTS, mediaType)) return null;
  return GENERATED_ARTIFACTS[mediaType as keyof typeof GENERATED_ARTIFACTS].render({
    entry,
    uri,
  });
}
