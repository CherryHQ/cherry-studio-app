import { Section } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

import type { StudioPage } from '../../hooks/useStudioNavigation';
import type { StudioSession } from '../../hooks/useStudioSession';
import { describeTask } from '../../utils/taskState';
import { BoardOverview } from '../BoardOverview';
import { BoardStage } from '../BoardStage';
import { NewNode } from '../NewNode';
import { NodeConnections } from '../NodeConnections';
import { StudioPainting } from '../StudioPainting';

export function StudioCanvas({
  session,
  page,
}: {
  session: Pick<
    StudioSession,
    'document' | 'jobs' | 'nav' | 'receipts' | 'actions' | 'select' | 'loading'
  >;
  page: Extract<StudioPage, { kind: 'canvas' | 'nodes' | 'image' | 'add' | 'connect' | 'port' }>;
}) {
  const { t, format } = useI18n();
  const { document, jobs, nav, receipts, actions, select, loading } = session;
  const { board, dispatch } = document;
  switch (page.kind) {
    case 'canvas':
      return (
        <BoardStage
          board={board}
          camera={nav.camera}
          receipts={receipts}
          initialViewport={nav.viewport}
          onMove={actions.move}
          onConnect={actions.propose}
          onSelect={select}
          onCopy={actions.copy}
          onRemove={actions.remove}
          onOpen={actions.open}
          onAdd={(point) => nav.push({ kind: 'add', point })}
          onPort={(id, port, point) => nav.push({ kind: 'port', id, port, point })}
          onTimeline={nav.showTimeline}
          onList={() => nav.push({ kind: 'nodes' })}
          undo={document.canUndo ? () => dispatch({ type: 'undo' }) : undefined}
          redo={document.canRedo ? () => dispatch({ type: 'redo' }) : undefined}
          status={(node) => {
            if (node.kind !== 'video') return {};
            if (!node.run) return { detail: t('videoStudio.draft') };
            const task = jobs.tasks.get(node.run.intentId);
            const receipt = receipts.get(node.run.intentId);
            if (receipt) return {};
            if (!task && (jobs.isLoading || loading))
              return { state: 'pending', detail: t('fileViewer.loading') };
            return {
              state: task?.active
                ? 'pending'
                : task?.job.status === 'completed'
                  ? undefined
                  : 'error',
              detail: describeTask(t, format, task),
            };
          }}
        />
      );
    case 'nodes':
      return (
        <BoardOverview
          board={board}
          onOpen={actions.open}
          onFocus={(node) => {
            select(node.id);
            nav.focus(node);
          }}
        />
      );
    case 'image':
      return (
        <StudioPainting
          prompt={page.prompt}
          sourceId={page.sourceId}
          onPlace={(asset) => actions.importAssets([asset], page.point)}
        />
      );
    case 'add':
      return (
        <NewNode
          onNew={(kind) => actions.add(kind, page.point)}
          onBrowse={() => nav.push({ kind: 'assets', point: page.point })}
          onImport={(assets) => actions.importAssets(assets, page.point)}
        >
          <Section.Item
            label={t('painting.input.generate')}
            onPress={() => nav.push({ kind: 'image', point: page.point })}
            showChevron
          />
        </NewNode>
      );
    case 'connect':
    case 'port':
      return (
        <NodeConnections
          board={board}
          page={page}
          receipts={receipts}
          onConnect={actions.connect}
          onDetach={actions.detach}
          onChoose={actions.propose}
          onEdit={actions.open}
          onPaint={(point, prompt, sourceId) =>
            nav.push({ kind: 'image', point, prompt, sourceId })
          }
        />
      );
  }
}
