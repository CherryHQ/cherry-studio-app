import { ContentState } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

import type { StudioPage } from '../../hooks/useStudioNavigation';
import type { StudioSession } from '../../hooks/useStudioSession';
import type { StudioAsset } from '../../utils/assets';
import { acceptClip, addScene, newScene } from '../../utils/storyboard';
import { splitClip } from '../../utils/timeline';
import { AssetBrowser } from '../AssetBrowser';
import { ClipChoice } from '../ClipChoice';
import { ClipEditor } from '../ClipEditor';
import { MovieExport } from '../MovieExport';
import { Playlist } from '../Playlist';
import { ScenePicker } from '../ScenePicker';
import { ShareEditList } from '../ShareEditList';
import { Storyboard } from '../Storyboard';
import { TimelineOutput } from '../TimelineOutput';

export function StudioTimeline({
  session,
  page,
}: {
  session: Pick<StudioSession, 'nav' | 'document' | 'receipts' | 'actions' | 'jobs' | 'movie'>;
  page: Extract<
    StudioPage,
    {
      kind:
        | 'timeline'
        | 'scenes'
        | 'pickClip'
        | 'clip'
        | 'trim'
        | 'playlist'
        | 'movie'
        | 'transfer';
    }
  >;
}) {
  const { t } = useI18n();
  const { document, nav, receipts, actions, jobs } = session;
  const { board, dispatch } = document;
  const choose = (fileId: string, replaceId?: string) =>
    nav.push({ kind: 'clip', fileId, replaceId });

  switch (page.kind) {
    case 'scenes':
      return (
        <ScenePicker
          board={board}
          receipts={receipts}
          onClip={choose}
          onPlan={(node) => {
            actions.edit(addScene(board, node));
            nav.showTimeline();
          }}
        />
      );
    case 'pickClip': {
      const open = (asset: StudioAsset) => choose(asset.fileId, page.replaceId);
      return (
        <AssetBrowser
          filter="video"
          onChoose={open}
          onPreview={open}
          chooseLabel={t('videoStudio.useClip')}
        />
      );
    }
    case 'playlist':
      return <Playlist board={board} />;
    case 'transfer':
      return <ShareEditList composition={page.input} />;
    case 'movie':
      return (
        <MovieExport
          input={page.input}
          title={board.title}
          movie={session.movie}
          onReady={nav.showMovie}
        />
      );
    case 'trim':
    case 'clip': {
      const previous = board.sequence.find((item) => item.id === page.replaceId);
      if (page.replaceId && !previous)
        return <ContentState.Error title={t('videoStudio.linkError')} />;
      if (page.kind === 'trim')
        return (
          <ClipEditor
            fileId={page.fileId}
            previous={previous}
            onCommit={(clip, splitAt) => {
              actions.edit(
                splitAt === undefined
                  ? acceptClip(board, clip, previous)
                  : splitClip(board, clip, splitAt),
              );
              nav.showTimeline();
            }}
          />
        );
      return (
        <ClipChoice
          onTrim={() => nav.push({ ...page, kind: 'trim' })}
          fileId={page.fileId}
          previous={previous}
          onUse={(clip) => {
            actions.edit(acceptClip(board, clip, previous));
            nav.showTimeline();
          }}
        />
      );
    }
    case 'timeline':
      return (
        <Storyboard
          board={board}
          tasks={jobs.tasks}
          receipts={receipts}
          onEdit={actions.edit}
          onChoose={(replaceId) => nav.push({ kind: 'pickClip', replaceId })}
          onBoard={() => nav.push({ kind: 'scenes' })}
          onNew={() => {
            const next = newScene(board, nav.center());
            actions.edit(next);
            if (next.focus) nav.push({ kind: 'video', id: next.focus });
          }}
          onOpen={(node) => nav.push({ kind: 'video', id: node.id })}
          onClip={(clip) => nav.push({ kind: 'trim', fileId: clip.fileId, replaceId: clip.id })}
          onAdopt={choose}
          onReview={(proposals) => nav.push({ kind: 'review', proposals })}
          undo={document.canUndo ? () => dispatch({ type: 'undo' }) : undefined}
          redo={document.canRedo ? () => dispatch({ type: 'redo' }) : undefined}
        >
          <TimelineOutput
            board={board}
            onPreview={() => nav.push({ kind: 'playlist' })}
            onChange={(layout) => actions.edit({ ...board, layout })}
            onTransfer={(input) => nav.push({ kind: 'transfer', input })}
            onExport={(input) => nav.push({ kind: 'movie', input })}
          />
        </Storyboard>
      );
  }
}
