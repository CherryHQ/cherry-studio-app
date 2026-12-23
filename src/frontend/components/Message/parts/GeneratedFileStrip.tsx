import { BackgroundPressExclusion } from '@cherrystudio/ui/components';
import { memo } from 'react';

import {
  FileEntryAttachment,
  resolveFilePresentation,
  useResolvedFile,
} from '@/frontend/components/FileEntryPreview';
import type { FileEntryId } from '@/shared/data/types/file';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { renderGeneratedArtifact } from './artifactRegistry';
import { useMessageFileRenderer } from './MessageFileRendererContext';

type MessageFilePart = Extract<CherryMessagePart, { type: 'file' }>;

/**
 * Assistant deliverables: images themselves, and file rows for other kinds. Each file is its own
 * block in the message column, so a hidden artifact leaves no gap behind.
 */
export const GeneratedFileStrip = memo(function GeneratedFileStrip({
  initialImageAspectRatio,
  ...files
}: {
  initialImageAspectRatio?: number;
} & (
  | { part: MessageFilePart; partKey: string }
  | { parts: readonly MessageFilePart[]; partKeys?: readonly string[] }
)) {
  const renderFile = useMessageFileRenderer();
  const render = (part: MessageFilePart, key: string) => {
    if (renderFile) {
      const content = renderFile(key, part);
      return content ? (
        <BackgroundPressExclusion fullWidth key={key}>
          {content}
        </BackgroundPressExclusion>
      ) : null;
    }
    const entryId = readCherryMeta(part)?.fileEntryId as FileEntryId | undefined;
    return entryId ? (
      <GeneratedFile
        entryId={entryId}
        initialAspectRatio={initialImageAspectRatio}
        key={part.url}
      />
    ) : null;
  };

  return 'part' in files
    ? render(files.part, files.partKey)
    : files.parts.map((part, index) => render(part, files.partKeys?.[index] ?? part.url));
});

function GeneratedFile({
  entryId,
  initialAspectRatio,
}: {
  entryId: FileEntryId;
  initialAspectRatio?: number;
}) {
  // Shares the attachment's queries. An existing image entry can show an inline error.
  const { data, entry, isLoading } = useResolvedFile(entryId);
  const artifact = entry && data?.uri ? renderGeneratedArtifact(entry, data.uri) : null;
  if (artifact) {
    return <BackgroundPressExclusion fullWidth>{artifact}</BackgroundPressExclusion>;
  }
  if (!isLoading && !data && !(entry && resolveFilePresentation(entry).inline === 'image')) {
    return null;
  }

  return (
    <BackgroundPressExclusion fullWidth>
      <FileEntryAttachment entryId={entryId} initialAspectRatio={initialAspectRatio} />
    </BackgroundPressExclusion>
  );
}
