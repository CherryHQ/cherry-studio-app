import { Button, ContentState, Section } from '@cherrystudio/ui/components';
import { ScrollPage } from '@cherrystudio/ui/layout';

import { useI18n } from '@/frontend/i18n';
import type { BoardNode, VideoBoard } from '@/shared/data/types/videoBoard';

import { nodeTitle } from '../../utils/nodeLabels';

export function BoardOverview({
  board,
  onFocus,
  onOpen,
}: {
  board: VideoBoard;
  onFocus: (node: BoardNode) => void;
  onOpen: (node: BoardNode) => void;
}) {
  const { t } = useI18n();
  return (
    <ScrollPage gap="group">
      {board.nodes.length ? (
        <Section>
          {board.nodes.map((node) => (
            <Section.Item
              key={node.id}
              label={nodeTitle(t, board, node)}
              description={
                node.kind === 'text'
                  ? node.text
                  : node.kind === 'asset'
                    ? node.fileId
                    : node.recipe.prompt
              }
              onPress={() => onFocus(node)}
              trailing={
                <Button size="sm" variant="secondary" onPress={() => onOpen(node)}>
                  <Button.Label>{t('common.edit')}</Button.Label>
                </Button>
              }
            />
          ))}
        </Section>
      ) : (
        <ContentState.Empty title={t('videoStudio.empty')} />
      )}
    </ScrollPage>
  );
}
