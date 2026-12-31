import { Section } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';
import type { BoardVideo, VideoBoard } from '@/shared/data/types/videoBoard';

import { nodeTitle } from '../../utils/nodeLabels';
import { describeOptions } from '../../utils/recipe';
export function VersionList({
  board,
  node,
  onOpen,
}: {
  board: VideoBoard;
  node: BoardVideo;
  onOpen(node: BoardVideo): void;
}) {
  const { t, format } = useI18n();
  const others = board.nodes.filter(
    (item): item is BoardVideo =>
      item.kind === 'video' && item.id !== node.id && item.seriesId === node.seriesId,
  );
  if (!others.length) return null;
  return (
    <Section title={t('videoStudio.versions')}>
      {others.map((item) => (
        <Section.Item
          key={item.id}
          label={nodeTitle(t, board, item)}
          onPress={() => onOpen(item)}
          showChevron
          description={[
            item.run ? undefined : t('videoStudio.draft'),
            item.recipe.uniqueModelId,
            describeOptions(t, format, item.recipe),
            item.recipe.prompt,
          ]
            .filter(Boolean)
            .join(' · ')}
        />
      ))}
    </Section>
  );
}
