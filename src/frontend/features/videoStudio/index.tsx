import { Button, ContentState, Tabs, useAlert } from '@cherrystudio/ui/components';
import { PageContainer } from '@cherrystudio/ui/layout';

import { useBoardReceipts, useVideoTasks } from '@/frontend/data/videos';
import { useI18n } from '@/frontend/i18n';
import type { Creation } from '@/shared/data/types/creation';
import { inputKind } from '@/shared/data/types/videoBoard';

import { AssetBrowser } from './components/AssetBrowser';
import { AssetDetail } from './components/AssetDetail';
import { BoardOverview } from './components/BoardOverview';
import { BoardStage } from './components/BoardStage';
import { NewNode } from './components/NewNode';
import { NodeConnections } from './components/NodeConnections';
import { ReviewSubmission } from './components/ReviewSubmission';
import { StudioHeader } from './components/StudioHeader';
import { StudioHome } from './components/StudioHome';
import { TakeDetails } from './components/TakeDetails';
import { TaskList } from './components/TaskList';
import { TextNodeEditor } from './components/TextNodeEditor';
import { VersionList } from './components/VersionList';
import { VideoEditor } from './components/VideoEditor';
import { useCanvasActions } from './hooks/useCanvasActions';
import { useStudioDocument } from './hooks/useStudioDocument';
import { useStudioNavigation } from './hooks/useStudioNavigation';
import { useSubmission } from './hooks/useSubmission';
import { replaceNode } from './utils/board';
import { mediaForNode } from './utils/links';
import { proposal, recipeFromReceipt, recipeFromTask, restoreTask } from './utils/submission';
import { describeTask } from './utils/taskState';

export function VideoStudioScreen() {
  const { t, format } = useI18n();
  const { alert } = useAlert();
  const document = useStudioDocument();
  const { board, dispatch } = document;
  const jobs = useVideoTasks();
  const submission = useSubmission(document, jobs);
  const nav = useStudioNavigation({ ...document, busy: document.busy || submission.busy });
  const { page } = nav;
  const ids = board.nodes.flatMap((node) =>
    node.kind === 'video' && node.run ? [node.run.intentId] : [],
  );
  if (page.kind === 'take') ids.push(page.intentId);
  const { receipts, isLoading: loading, refresh: refreshReceipt } = useBoardReceipts(ids);
  const actions = useCanvasActions(document, nav, receipts);
  const select = (id: string | null) => dispatch({ type: 'select', id });
  const onSave = (copy = false) =>
    void document.save(receipts, nav.camera.current?.snapshot() ?? nav.viewport, copy);

  const top = page.kind === 'home' || (page.kind === 'assets' && !page.target && !page.point);

  function remix(receipt: Creation) {
    const task = jobs.tasks.get(receipt.id);
    if (task) return actions.editDraft(recipeFromTask(task));
    const open = () => actions.editDraft(recipeFromReceipt(receipt));
    if (!receipt.files.input.length) return open();
    alert.confirm({
      title: t('videoStudio.remix'),
      description: t('videoStudio.rolesMissing'),
      confirmLabel: t('videoStudio.remix'),
      onConfirm: open,
    });
  }
  function take(intentId: string, fromList = false) {
    const task = jobs.tasks.get(intentId);
    const item = board.nodes.find((n) => n.kind === 'video' && n.run?.intentId === intentId);
    const node = item?.kind === 'video' ? item : undefined;
    const locate = node
      ? () => {
          select(node.id);
          nav.focus(node);
        }
      : task
        ? () => actions.place(restoreTask(board, task, nav.center()))
        : undefined;
    return (
      <TakeDetails
        key={intentId}
        intentId={intentId}
        node={node}
        receipts={receipts}
        jobs={jobs}
        loading={jobs.isLoading || loading}
        onRefresh={() => {
          void jobs.refresh();
          void refreshReceipt(intentId);
        }}
        onLocate={fromList ? locate : undefined}
        onCopy={
          node
            ? () => actions.branch(node)
            : task
              ? () => actions.editDraft(recipeFromTask(task))
              : undefined
        }
        onPreview={(asset) => nav.push({ kind: 'preview', asset })}
        siblings={node ? <VersionList board={board} node={node} onOpen={actions.open} /> : null}
      />
    );
  }
  function content() {
    switch (page.kind) {
      case 'review':
        return (
          <ReviewSubmission
            proposals={page.proposals}
            busy={submission.busy}
            onConfirm={async (orders) => {
              const next = await submission.submit(orders);
              if (!next) return false;
              nav.showBoard();
              return true;
            }}
          />
        );
      case 'tasks':
        return <TaskList jobs={jobs} onOpen={(intentId) => nav.push({ kind: 'take', intentId })} />;
      case 'take':
        return take(page.intentId, true);
      case 'home':
        return (
          <StudioHome
            busy={document.busy}
            onOpen={(fileId) => document.open(fileId, nav.open)}
            currentTitle={document.baseFileId || document.dirty ? board.title : undefined}
            onResume={() => nav.showBoard()}
          />
        );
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
      case 'add':
        return (
          <NewNode
            onNew={(kind) => actions.add(kind, page.point)}
            onBrowse={() => nav.push({ kind: 'assets', point: page.point })}
            onImport={(assets) => actions.importAssets(assets, page.point)}
          />
        );
      case 'assets':
        return (
          <AssetBrowser
            filter={page.target ? inputKind(page.target.role) : undefined}
            onChoose={actions.choose}
            chooseLabel={
              page.target ? t(`videoStudio.role.${page.target.role}`) : t('videoStudio.place')
            }
            onPreview={(asset) => nav.push({ ...page, kind: 'preview', asset })}
          />
        );
      case 'preview': {
        const existing = board.nodes.find(
          (n) => mediaForNode(n, receipts)?.fileId === page.asset.fileId,
        );
        return (
          <AssetDetail asset={page.asset} onRemix={page.target ? undefined : remix}>
            <Button
              onPress={() => {
                if (existing && !page.target) {
                  select(existing.id);
                  nav.focus(existing);
                } else actions.choose(page.asset);
              }}
            >
              <Button.Label>
                {page.target
                  ? t(`videoStudio.role.${page.target.role}`)
                  : t(existing ? 'videoStudio.locate' : 'videoStudio.place')}
              </Button.Label>
            </Button>
          </AssetDetail>
        );
      }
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
          />
        );
      case 'text':
      case 'video': {
        const node = board.nodes.find((item) => item.id === page.id);
        if (!node || node.kind === 'asset' || node.kind !== page.kind)
          return <ContentState.Error title={t('videoStudio.linkError')} />;
        if (node.kind === 'text')
          return (
            <TextNodeEditor
              key={node.id}
              text={node.text}
              onEdit={(text, group) => actions.edit(replaceNode(board, { ...node, text }), group)}
              onDone={nav.back}
            />
          );
        if (node.run) return take(node.run.intentId);
        return (
          <VideoEditor
            onReview={() => {
              const plan = proposal(node, board);
              if (plan) nav.push({ kind: 'review', proposals: [plan] });
            }}
            key={node.id}
            node={node}
            nodes={board.nodes}
            onEdit={(recipe, group) => actions.edit(replaceNode(board, { ...node, recipe }), group)}
            onChoose={(role) => nav.push({ kind: 'assets', target: { id: node.id, role } })}
          >
            <Button variant="secondary" onPress={nav.back}>
              <Button.Label>{t('common.done')}</Button.Label>
            </Button>
            <VersionList board={board} node={node} onOpen={actions.open} />
          </VideoEditor>
        );
      }
    }
  }
  return (
    <PageContainer
      flex
      gutter="none"
      surface="background"
      safeArea={page.kind === 'assets' ? 'sides' : 'sidesAndBottom'}
    >
      <StudioHeader
        running={[...jobs.tasks.values()].filter((item) => item.active).length}
        nav={nav}
        document={document}
        onSave={onSave}
      />
      {content()}
      {top ? (
        <PageContainer>
          <Tabs
            variant="underline"
            value={page.kind === 'assets' ? 'assets' : 'home'}
            items={[
              { value: 'home', label: t('videoStudio.board') },
              { value: 'assets', label: t('videoStudio.assets') },
            ]}
            onValueChange={(kind) =>
              nav.showTab(kind === 'home' ? { kind: 'home' } : { kind: 'assets' })
            }
          />
        </PageContainer>
      ) : null}
    </PageContainer>
  );
}
