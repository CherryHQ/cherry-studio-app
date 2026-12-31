import { Button, ContentState, Tabs, Typography } from '@cherrystudio/ui/components';
import { PageContainer, ScrollPage } from '@cherrystudio/ui/layout';

import { useBoardReceipts } from '@/frontend/data/videos';
import { useI18n } from '@/frontend/i18n';
import { inputKind } from '@/shared/data/types/videoBoard';

import { AssetBrowser } from './components/AssetBrowser';
import { AssetDetail } from './components/AssetDetail';
import { BoardOverview } from './components/BoardOverview';
import { BoardStage } from './components/BoardStage';
import { NewNode } from './components/NewNode';
import { NodeConnections } from './components/NodeConnections';
import { StudioHeader } from './components/StudioHeader';
import { StudioHome } from './components/StudioHome';
import { TextNodeEditor } from './components/TextNodeEditor';
import { VideoEditor } from './components/VideoEditor';
import { useCanvasActions } from './hooks/useCanvasActions';
import { useStudioDocument } from './hooks/useStudioDocument';
import { useStudioNavigation } from './hooks/useStudioNavigation';
import { replaceNode } from './utils/board';
import { mediaForNode } from './utils/links';

export function VideoStudioScreen() {
  const { t } = useI18n();
  const document = useStudioDocument();
  const { board, dispatch } = document;
  const nav = useStudioNavigation(document);
  const { page } = nav;
  const ids = board.nodes.flatMap((node) =>
    node.kind === 'video' && node.run ? [node.run.intentId] : [],
  );
  const { receipts } = useBoardReceipts(ids);
  const actions = useCanvasActions(document, nav, receipts);
  const select = (id: string | null) => dispatch({ type: 'select', id });
  const onSave = (copy = false) =>
    void document.save(receipts, nav.camera.current?.snapshot() ?? nav.viewport, copy);

  const top = page.kind === 'home' || (page.kind === 'assets' && !page.target && !page.point);

  function content() {
    switch (page.kind) {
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
            status={(node) =>
              node.kind === 'video' && !node.run ? { detail: t('videoStudio.draft') } : {}
            }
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
          <AssetDetail asset={page.asset}>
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
        if (node.run) {
          const output = mediaForNode(node, receipts);
          const copy = (
            <Button onPress={() => actions.copy(node)}>
              <Button.Label>{t('videoStudio.copyRun')}</Button.Label>
            </Button>
          );
          return output ? (
            <AssetDetail asset={output}>{copy}</AssetDetail>
          ) : (
            <ScrollPage gap="group">
              <Typography.Body selectable>{node.recipe.prompt}</Typography.Body>
              {copy}
            </ScrollPage>
          );
        }
        return (
          <VideoEditor
            key={node.id}
            node={node}
            nodes={board.nodes}
            onEdit={(recipe, group) => actions.edit(replaceNode(board, { ...node, recipe }), group)}
            onChoose={(role) => nav.push({ kind: 'assets', target: { id: node.id, role } })}
          >
            <Button variant="secondary" onPress={nav.back}>
              <Button.Label>{t('common.done')}</Button.Label>
            </Button>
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
      <StudioHeader nav={nav} document={document} onSave={onSave} />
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
