import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import ListIcon from '@cherrystudio/app-icons/icons/list-checks';
import MinusIcon from '@cherrystudio/app-icons/icons/minus';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import RedoIcon from '@cherrystudio/app-icons/icons/redo-2';
import TrashIcon from '@cherrystudio/app-icons/icons/trash-2';
import UndoIcon from '@cherrystudio/app-icons/icons/undo-2';
import {
  Button,
  ContentState,
  MediaBoard,
  Typography,
  type FreeformBoardHandle,
  type FreeformBoardNode,
  type FreeformBoardProps,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, PageContainer } from '@cherrystudio/ui/layout';
import { useMemo, useState, type RefObject } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { Creation } from '@/shared/data/types/creation';
import type { BoardNode, VideoBoard } from '@/shared/data/types/videoBoard';

import { boardEdges, nodeOutput, textForDraft } from '../../utils/board';
import { nodeLabel } from '../../utils/nodeLabels';
import { AssetPoster } from '../AssetPoster';

type Props = Pick<
  FreeformBoardProps,
  'onMove' | 'onConnect' | 'onAdd' | 'onPort' | 'initialViewport'
> & {
  board: VideoBoard;
  camera: RefObject<FreeformBoardHandle | null>;
  receipts: ReadonlyMap<string, Creation>;
  undo?: () => void;
  redo?: () => void;
  onSelect(id: string | null): void;
  onOpen(node: BoardNode): void;
  onCopy(node: BoardNode): void;
  onRemove(node: BoardNode): void;
  onList(): void;
  onTimeline(): void;
  status(node: BoardNode): Pick<FreeformBoardNode, 'state' | 'detail'>;
};

export function BoardStage({
  board,
  camera,
  receipts,
  undo,
  redo,
  onSelect,
  onOpen,
  onCopy,
  onRemove,
  onList,
  onTimeline,
  status,
  ...handlers
}: Props) {
  const { t, format } = useI18n();
  const [zoom, setZoom] = useState(1);
  const selected = board.nodes.find((node) => node.id === board.focus);
  const edges = useMemo(() => boardEdges(board.nodes), [board.nodes]);
  const nodes = useMemo(
    () =>
      board.nodes.map((node, index): FreeformBoardNode => {
        const title = [index + 1, nodeLabel(t, node)].join(' · ');
        const fileId = nodeOutput(node, receipts);
        const prompt =
          node.kind === 'text'
            ? node.text
            : node.kind === 'video'
              ? node.run
                ? node.recipe.prompt
                : textForDraft(node.recipe, board.nodes)
              : '';
        const { state, detail } = status(node);
        return {
          id: node.id,
          x: node.x,
          y: node.y,
          title,
          state,
          detail: detail || prompt || title,
          accessibilityLabel: [title, detail, prompt].filter(Boolean).join(', '),
          preview: fileId ? (
            <AssetPoster fileId={fileId} />
          ) : (
            <Typography.Compact numberOfLines={4} tone="muted">
              {prompt || detail || t('common.edit')}
            </Typography.Compact>
          ),
          testID: `video-node-${index}`,
        };
      }),
    [board, receipts, status, t],
  );
  const add = () => handlers.onAdd(camera.current?.center() ?? { x: 0, y: 0 });

  return (
    <ContentStack size="fill" gap="compact">
      {nodes.length ? (
        <MediaBoard.Freeform
          {...handlers}
          nodes={nodes}
          edges={edges}
          ref={camera}
          selectedId={board.focus}
          onZoomChange={setZoom}
          onClearSelection={() => onSelect(null)}
          onActivate={(id) => {
            if (selected?.id === id) onOpen(selected);
            else onSelect(id);
          }}
          labels={{
            input: t('videoStudio.input'),
            output: t('videoStudio.output'),
            openHint: t('videoStudio.openHint'),
          }}
          testID="video-canvas"
        />
      ) : (
        <ContentStack size="fill" justify="center">
          <ContentState.Empty
            title={t('videoStudio.empty')}
            description={t('videoStudio.emptyHint')}
            primaryAction={{ children: t('videoStudio.add'), onPress: add }}
          />
        </ContentStack>
      )}
      <PageContainer gutter="compact">
        <ContentStack gap="compact">
          {selected ? (
            <Inline gap="compact" justify="between" wrap>
              <Button
                size="sm"
                variant="secondary"
                onPress={() => onOpen(selected)}
                testID="video-open"
              >
                <Button.Label>
                  {t(
                    selected.kind === 'asset' || (selected.kind === 'video' && !!selected.run)
                      ? 'filePreview.openWith'
                      : 'common.edit',
                  )}
                </Button.Label>
              </Button>
              {selected.kind === 'video' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => handlers.onPort(selected.id, 'input')}
                >
                  <Button.Label>{t('videoStudio.input')}</Button.Label>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                onPress={() => handlers.onPort(selected.id, 'output')}
              >
                <Button.Label>{t('videoStudio.output')}</Button.Label>
              </Button>
              <Button
                accessibilityLabel={t('common.copy')}
                icon={<CopyIcon />}
                size="sm"
                variant="ghost"
                onPress={() => onCopy(selected)}
              />
              <Button
                accessibilityLabel={t('videoStudio.remove')}
                icon={<TrashIcon />}
                size="sm"
                variant="ghost"
                onPress={() => onRemove(selected)}
              />
            </Inline>
          ) : null}
          <Inline gap="tight" justify="between" wrap>
            <Button
              size="sm"
              variant="ghost"
              icon={<UndoIcon />}
              disabled={!undo}
              accessibilityLabel={t('imageEditor.undo')}
              onPress={undo}
            />
            <Button
              size="sm"
              variant="ghost"
              icon={<RedoIcon />}
              disabled={!redo}
              accessibilityLabel={t('imageEditor.redo')}
              onPress={redo}
            />
            <Button
              size="sm"
              variant="ghost"
              icon={<MinusIcon />}
              accessibilityLabel={t('videoStudio.zoomOut')}
              onPress={() => camera.current?.zoomBy(0.8)}
            />
            <Button
              size="sm"
              variant="secondary"
              accessibilityLabel={t('videoStudio.fit')}
              onPress={() => camera.current?.fit()}
            >
              <Button.Label>{format.percent(zoom, { maximumFractionDigits: 0 })}</Button.Label>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon={<PlusIcon />}
              accessibilityLabel={t('videoStudio.zoomIn')}
              onPress={() => camera.current?.zoomBy(1.25)}
            />
            <Button
              size="sm"
              variant="ghost"
              icon={<ListIcon />}
              accessibilityLabel={t('videoStudio.nodes')}
              onPress={onList}
            />
            <Button size="sm" variant="secondary" onPress={onTimeline} testID="video-timeline-open">
              <Button.Label>{t('videoStudio.timeline')}</Button.Label>
            </Button>
            <Button
              shape="pill"
              icon={<PlusIcon />}
              accessibilityLabel={t('videoStudio.add')}
              onPress={add}
              testID="video-add"
            />
          </Inline>
        </ContentStack>
      </PageContainer>
    </ContentStack>
  );
}
