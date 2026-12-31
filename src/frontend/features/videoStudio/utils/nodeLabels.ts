import type { Translate } from '@/frontend/i18n';
import type { BoardNode, VideoBoard } from '@/shared/data/types/videoBoard';

export function nodeLabel(t: Translate, node: BoardNode) {
  if (node.kind === 'text') return t('videoStudio.text');
  if (node.kind === 'video') return t(`videoStudio.mode.${node.recipe.mode}`);
  if (node.media === 'image') return t('library.filter.images');
  return t(`settings.provider.models.classification.${node.media}`);
}

export function nodeTitle(t: Translate, board: VideoBoard, node: BoardNode) {
  return `${board.nodes.findIndex((item) => item.id === node.id) + 1} · ${nodeLabel(t, node)}`;
}
