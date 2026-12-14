import { MediaBoard, type MediaBoardNode } from '@cherrystudio/ui/components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  paintingJobParamValues,
  readPaintingJobFailure,
} from '@/frontend/data/paintings/usePaintingJobs';
import { isSvgMediaType } from '@/shared/utils/imageFileTypes';
import { imageParamsAspectRatio } from '@/shared/utils/imageGenerationParams';

import type { PaintingBoardData, PaintingBoardNode } from '../hooks/usePaintingBoard';
import { paintingFailurePresentation } from '../utils/paintingFailurePresentation';

function nodeRequestedAspectRatio(node: PaintingBoardNode): number {
  const jobParams =
    node.status.kind === 'generating' || node.status.kind === 'stopped'
      ? paintingJobParamValues(node.status.job)
      : undefined;
  return imageParamsAspectRatio(jobParams ?? node.painting?.params);
}

// A first tap picks a reference for the next image. A second tap opens that image in Focus.
export function PaintingBoardOverview({
  active,
  board,
  modelName,
  onClearSelection,
  onCopyPrompt,
  onInspectPrompt,
  onOpen,
  onSelect,
  selectedNodeId,
}: {
  active: boolean;
  board: PaintingBoardData;
  modelName: (node: PaintingBoardNode) => string | undefined;
  onClearSelection: () => void;
  onCopyPrompt?: (prompt: string) => void;
  onInspectPrompt?: (node: PaintingBoardNode) => void;
  onOpen: (nodeId: string) => void;
  onSelect: (nodeId: string) => void;
  selectedNodeId: string | null;
}) {
  const { t } = useTranslation();
  const graph = useMemo(() => {
    const sequence = new Map(board.paintings.map((painting, i) => [painting.id, i + 1]));
    const nodes = board.graph.nodes.map((ref): MediaBoardNode => {
      const { id } = ref;
      const source = ref.kind === 'import';
      const node = board.nodes.get(id);
      if (!node) return { id, source };
      const caption = node.painting?.brief ?? node.painting?.prompt ?? '';
      const thumbnail = node.images[0];
      const detail =
        node.kind === 'import'
          ? t('painting.board.imported')
          : node.status.kind === 'generating'
            ? t('painting.status.generating')
            : node.status.kind === 'stopped'
              ? t(
                  paintingFailurePresentation(
                    node.status.reason,
                    readPaintingJobFailure(node.status.job),
                    node.status.job?.error?.message,
                  ).titleKey,
                )
              : modelName(node);

      return {
        id,
        source,
        card: {
          accessibilityLabel: caption || t('painting.board.importedImage'),
          caption,
          detail,
          sequence: node.painting ? sequence.get(node.painting.id) : undefined,
          aspectRatio: nodeRequestedAspectRatio(node),
          state:
            node.status.kind === 'generating'
              ? 'pending'
              : node.status.kind === 'stopped'
                ? 'error'
                : undefined,
          thumbnail: thumbnail
            ? {
                uri: thumbnail.uri,
                recyclingKey: thumbnail.fileEntryId,
                badge: isSvgMediaType(thumbnail.mediaType) ? 'SVG' : undefined,
                count: node.images.length,
              }
            : undefined,
          testIDs: {
            title: `painting-prompt-${id}`,
            item: `painting-board-node-${id}`,
            badge: `painting-board-svg-badge-${id}`,
            caption: `painting-prompt-preview-${id}`,
          },
        },
      };
    });
    return { nodes, edges: board.graph.edges };
  }, [board.graph, board.nodes, board.paintings, modelName, t]);
  return (
    <MediaBoard
      active={active}
      graph={graph}
      labels={{
        inspectCaption: t('painting.board.showPrompt'),
        copyCaptionHint: t('painting.board.copyPromptHint'),
        openHint: t('painting.board.openHint'),
      }}
      onActivate={(id) => (id === selectedNodeId ? onOpen(id) : onSelect(id))}
      onClearSelection={onClearSelection}
      onCopyCaption={onCopyPrompt}
      onInspectCaption={
        onInspectPrompt
          ? (id) => {
              const node = board.nodes.get(id);
              if (node) onInspectPrompt(node);
            }
          : undefined
      }
      selectedId={selectedNodeId}
      testID="painting-board-canvas"
    />
  );
}
