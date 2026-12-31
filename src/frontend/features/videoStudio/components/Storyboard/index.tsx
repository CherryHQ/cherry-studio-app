import RedoIcon from '@cherrystudio/app-icons/icons/redo-2';
import UndoIcon from '@cherrystudio/app-icons/icons/undo-2';
import { Button, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline, ScrollPage } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { VideoTask } from '@/shared/contracts/videos';
import type { Creation } from '@/shared/data/types/creation';
import type { BoardClip, BoardVideo, VideoBoard } from '@/shared/data/types/videoBoard';
import { clipDuration } from '@/shared/data/types/videoEditing';

import { nodeOutput, textForDraft } from '../../utils/board';
import { seconds } from '../../utils/recipe';
import { isClip } from '../../utils/storyboard';
import { proposal, type Proposal } from '../../utils/submission';
import { describeTask } from '../../utils/taskState';
import { AssetPoster } from '../AssetPoster';
import { SequenceControls } from '../SequenceControls';

type Props = {
  board: VideoBoard;
  receipts: ReadonlyMap<string, Creation>;
  tasks: ReadonlyMap<string, VideoTask>;
  onEdit(board: VideoBoard): void;
  onChoose(id?: string): void;
  onNew(): void;
  onBoard(): void;
  onOpen(node: BoardVideo): void;
  onClip(clip: BoardClip): void;
  onAdopt(fileId: string, id: string): void;
  onReview(proposals: Proposal[]): void;
  undo?: () => void;
  redo?: () => void;
  children?: ReactNode;
};

export function Storyboard({
  board,
  receipts,
  tasks,
  onEdit,
  onChoose,
  onNew,
  onBoard,
  onOpen,
  onClip,
  onAdopt,
  onReview,
  undo,
  redo,
  children,
}: Props) {
  const { t, format } = useI18n();
  const nodes = new Map(board.nodes.map((node) => [node.id, node]));
  const clips = board.sequence.filter(isClip);
  const durationMs = clips.reduce((sum, clip) => sum + clipDuration(clip), 0);
  const drafts = board.sequence.flatMap((item) => {
    const node = !isClip(item) && nodes.get(item.nodeId);
    return node && node.kind === 'video' && !node.run ? [node] : [];
  });
  const orders = drafts
    .map((draft) => proposal(draft, board))
    .filter((order) => order !== undefined);
  const needsEdit = drafts.length !== orders.length;
  return (
    <ScrollPage gap="group" testID="video-timeline">
      <ContentStack gap="compact">
        <Inline justify="between" wrap>
          <Typography.Heading>
            {[
              format.number(clips.length) + ' / ' + format.number(board.sequence.length),
              seconds(format, durationMs / 1000),
            ].join(' · ')}
          </Typography.Heading>
          <Inline gap="tight">
            <Button
              size="sm"
              variant="ghost"
              icon={<UndoIcon />}
              accessibilityLabel={t('imageEditor.undo')}
              disabled={!undo}
              onPress={undo}
            />
            <Button
              size="sm"
              variant="ghost"
              icon={<RedoIcon />}
              accessibilityLabel={t('imageEditor.redo')}
              disabled={!redo}
              onPress={redo}
            />
          </Inline>
        </Inline>
        <Typography.Description>{t('videoStudio.timelineHint')}</Typography.Description>
        <Inline gap="compact" wrap>
          <Button size="sm" variant="secondary" onPress={() => onChoose()} testID="video-clip-add">
            <Button.Label>{t('videoStudio.assets')}</Button.Label>
          </Button>
          <Button size="sm" variant="secondary" onPress={onBoard}>
            <Button.Label>{t('videoStudio.fromBoard')}</Button.Label>
          </Button>
          <Button size="sm" variant="secondary" onPress={onNew}>
            <Button.Label>{t('videoStudio.addShot')}</Button.Label>
          </Button>
        </Inline>
      </ContentStack>
      {children}
      {drafts.length ? (
        <ContentStack gap="compact">
          <Button
            disabled={needsEdit}
            onPress={() => onReview(orders)}
            testID="video-review-drafts"
          >
            <Button.Label>
              {[t('videoStudio.reviewDrafts'), format.number(drafts.length)].join(' · ')}
            </Button.Label>
          </Button>
          {needsEdit ? (
            <Typography.Description>{t('videoStudio.editDrafts')}</Typography.Description>
          ) : null}
        </ContentStack>
      ) : null}
      {board.sequence.map((item, index) => {
        const title = [t('videoStudio.shot'), format.number(index + 1)].join(' ');
        const origin = isClip(item) ? undefined : nodes.get(item.nodeId);
        const node = origin?.kind === 'video' ? origin : undefined;
        const fileId = node && nodeOutput(node, receipts);
        return (
          <Section title={title} key={item.id}>
            {isClip(item) ? (
              <Section.Item
                label={[
                  t('videoStudio.trim'),
                  seconds(format, clipDuration(item) / 1000),
                  item.muted ? t('videoStudio.mute') : undefined,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                description={[
                  seconds(format, item.inMs / 1000),
                  seconds(format, item.outMs / 1000),
                ].join(' – ')}
                trailing={<AssetPoster fileId={item.fileId} />}
                onPress={() => onClip(item)}
              />
            ) : node ? (
              <Section.Item
                label={
                  node.run
                    ? describeTask(
                        t,
                        format,
                        tasks.get(node.run.intentId),
                        receipts.get(node.run.intentId),
                      )
                    : t('videoStudio.draft')
                }
                description={
                  <Typography.Body numberOfLines={3}>
                    {node.run ? node.recipe.prompt : textForDraft(node.recipe, board.nodes)}
                  </Typography.Body>
                }
                trailing={fileId ? <AssetPoster fileId={fileId} /> : undefined}
                onPress={() => onOpen(node)}
              />
            ) : null}
            <Section.Item>
              <ContentStack gap="compact">
                {fileId ? (
                  <Button size="sm" variant="secondary" onPress={() => onAdopt(fileId, item.id)}>
                    <Button.Label>{t('videoStudio.useClip')}</Button.Label>
                  </Button>
                ) : null}
                <SequenceControls
                  title={title}
                  board={board}
                  index={index}
                  onEdit={onEdit}
                  onReplace={onChoose}
                />
              </ContentStack>
            </Section.Item>
          </Section>
        );
      })}
    </ScrollPage>
  );
}
