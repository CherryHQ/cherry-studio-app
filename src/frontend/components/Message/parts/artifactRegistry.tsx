import type { ReactNode } from 'react';

import type { FileEntry } from '@/shared/data/types/file';

export type GeneratedArtifactProps = {
  readonly entry: Pick<FileEntry, 'filename' | 'mediaType'>;
  readonly uri: string;
};

export type GeneratedArtifactDefinition = {
  readonly mediaType: string;
  readonly render: (props: GeneratedArtifactProps) => ReactNode;
};

const GENERATED_ARTIFACTS: Readonly<Record<string, GeneratedArtifactDefinition>> = {};

export function renderGeneratedArtifact(
  entry: Pick<FileEntry, 'filename' | 'mediaType'>,
  uri: string,
): ReactNode | null {
  const mediaType = entry.mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!Object.hasOwn(GENERATED_ARTIFACTS, mediaType)) return null;
  return GENERATED_ARTIFACTS[mediaType].render({
    entry,
    uri,
  });
}
