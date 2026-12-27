import { ContentState, Section } from '@cherrystudio/ui/components';
import { ScrollPage } from '@cherrystudio/ui/layout';

import { useI18n } from '@/frontend/i18n';
import type { Creation } from '@/shared/data/types/creation';
import type { BoardVideo, VideoBoard } from '@/shared/data/types/videoBoard';

import { nodeOutput, textForDraft } from '../../utils/board';
import { nodeTitle } from '../../utils/nodeLabels';
import { AssetPoster } from '../AssetPoster';

export function ScenePicker({
  board,
  receipts,
  onPlan,
  onClip,
}: {
  board: VideoBoard;
  receipts: ReadonlyMap<string, Creation>;
  onPlan: (node: BoardVideo) => void;
  onClip: (id: string) => void;
}) {
  const { t } = useI18n();
  const planned = new Set(
    board.sequence.flatMap((item) => ('nodeId' in item ? [item.nodeId] : [])),
  );
  const items = board.nodes.flatMap((node) => {
    if (node.kind === 'text' || (node.kind === 'asset' && node.media !== 'video')) return [];
    const file = nodeOutput(node, receipts);
    if (!file && planned.has(node.id)) return [];
    const description =
      node.kind === 'video'
        ? node.run
          ? node.recipe.prompt
          : textForDraft(node.recipe, board.nodes)
        : undefined;
    return [
      <Section.Item
        key={node.id}
        label={nodeTitle(t, board, node)}
        description={description}
        trailing={file ? <AssetPoster fileId={file} /> : undefined}
        onPress={() => {
          if (file) onClip(file);
          else if (node.kind === 'video') onPlan(node);
        }}
      />,
    ];
  });
  return (
    <ScrollPage gap="group">
      {items.length ? (
        <Section>{items}</Section>
      ) : (
        <ContentState.Empty title={t('videoStudio.noScenes')} />
      )}
    </ScrollPage>
  );
}
