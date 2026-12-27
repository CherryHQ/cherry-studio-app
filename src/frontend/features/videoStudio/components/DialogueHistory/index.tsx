import { Button, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';

import { useI18n } from '@/frontend/i18n';
import type { VideoTask } from '@/shared/contracts/videos';
import type { Creation } from '@/shared/data/types/creation';
import type { BoardNode, BoardVideo } from '@/shared/data/types/videoBoard';

import type { StudioAsset } from '../../utils/assets';
import { mediaForNode } from '../../utils/links';
import { describeTask } from '../../utils/taskState';
import { AssetPoster } from '../AssetPoster';

export function DialogueHistory({
  nodes,
  tasks,
  receipts,
  onOpen,
  onReference,
  onLocate,
}: {
  nodes: readonly BoardNode[];
  tasks: ReadonlyMap<string, VideoTask>;
  receipts: ReadonlyMap<string, Creation>;
  onOpen(node: BoardVideo): void;
  onLocate(node: BoardVideo): void;
  onReference(asset: StudioAsset): void;
}) {
  const { t, format } = useI18n();
  const items = nodes.filter((n): n is BoardVideo => n.kind === 'video' && n.idea !== undefined);
  if (!items.length) return null;
  return (
    <ContentStack gap="group">
      {items.toReversed().map((item) => {
        const output = mediaForNode(item, receipts);
        const run = item.run;
        const status = run
          ? describeTask(t, format, tasks.get(run.intentId), receipts.get(run.intentId))
          : t('videoStudio.draft');
        return (
          <Section key={item.id} title={item.idea || t('videoStudio.assets')}>
            <Section.Item
              label={status}
              onPress={() => onOpen(item)}
              showChevron
              description={
                <Typography.Body numberOfLines={4}>{item.recipe.prompt}</Typography.Body>
              }
            />
            {output ? (
              <Section.Item onPress={() => onOpen(item)}>
                <AssetPoster fileId={output.fileId} />
              </Section.Item>
            ) : null}
            <Section.Item>
              <Inline gap="compact" wrap>
                <Button size="sm" variant="secondary" onPress={() => onLocate(item)}>
                  <Button.Label>{t('videoStudio.locate')}</Button.Label>
                </Button>
                {output ? (
                  <Button size="sm" variant="secondary" onPress={() => onReference(output)}>
                    <Button.Label>{t('chat.quote.action')}</Button.Label>
                  </Button>
                ) : null}
              </Inline>
            </Section.Item>
          </Section>
        );
      })}
    </ContentStack>
  );
}
