import { MediaWorkspace } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { PaintingBoardNode } from '../hooks/usePaintingBoard';

/**
 * Where the focused image came from and what was made from it. Tapping a cell
 * walks along that edge; holding one previews it in place and releasing
 * returns, which is how two versions are compared.
 */
export function PaintingLineageStrip({
  childNodes,
  current,
  onFocus,
  onPreview,
  parents,
}: {
  childNodes: readonly PaintingBoardNode[];
  current: PaintingBoardNode | undefined;
  onFocus: (nodeId: string) => void;
  onPreview: (nodeId: string | null) => void;
  parents: readonly PaintingBoardNode[];
}) {
  const { t } = useTranslation();

  const version = (node: PaintingBoardNode, role: 'parent' | 'current' | 'child') => {
    const thumbnail = node.images[0];
    return {
      id: node.id,
      label: t(`painting.focus.lineage.${role}`),
      thumbnail: thumbnail
        ? { uri: thumbnail.uri, recyclingKey: thumbnail.fileEntryId }
        : undefined,
      state:
        node.status.kind === 'generating'
          ? 'pending'
          : node.status.kind === 'stopped'
            ? 'error'
            : undefined,
    } as const;
  };
  return (
    <MediaWorkspace.Versions
      parents={parents.map((node) => version(node, 'parent'))}
      current={current ? version(current, 'current') : undefined}
      descendants={childNodes.map((node) => version(node, 'child'))}
      onFocus={onFocus}
      onPreview={onPreview}
    />
  );
}
