import { Button, ContentState, Tabs } from '@cherrystudio/ui/components';
import { PageContainer } from '@cherrystudio/ui/layout';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { parseFileRoute } from '@/frontend/appShell/navigation/destinations';
import { ComposerSessionProvider } from '@/frontend/components/Composer';
import { useI18n } from '@/frontend/i18n';

import { DialogueComposer } from './components/DialogueComposer';
import { DialogueHistory } from './components/DialogueHistory';
import { ReceiptRemix } from './components/ReceiptRemix';
import { ReviewSubmission } from './components/ReviewSubmission';
import { StudioAssets } from './components/StudioAssets';
import { StudioCanvas } from './components/StudioCanvas';
import { StudioHeader } from './components/StudioHeader';
import { StudioHome } from './components/StudioHome';
import { StudioTake } from './components/StudioTake';
import { StudioTimeline } from './components/StudioTimeline';
import { TaskList } from './components/TaskList';
import { TextNodeEditor } from './components/TextNodeEditor';
import { VersionComparison } from './components/VersionComparison';
import { VersionList } from './components/VersionList';
import { VideoEditor } from './components/VideoEditor';
import { VideoHistory } from './components/VideoHistory';
import { useStudioSession, type StudioSource } from './hooks/useStudioSession';
import { replaceNode } from './utils/board';
import { placeIdea } from './utils/idea';
import { addScene, separateShots } from './utils/storyboard';
import { proposal } from './utils/submission';

export function VideoStudioScreen() {
  const params = useLocalSearchParams<{
    fileEntryId?: string | string[];
    sourceChat?: string | string[];
  }>();
  // Route seeds are read once. A parameter refresh must never overwrite a working draft.
  const [source] = useState<StudioSource | undefined>(() => {
    const { entryId, sourceChat, previewRequestId } = parseFileRoute(params);
    if (!entryId.success || previewRequestId) return;
    return { asset: { media: 'image', fileId: entryId.data }, sourceChat };
  });
  return (
    <ComposerSessionProvider>
      <Workspace source={source} />
    </ComposerSessionProvider>
  );
}

function Workspace({ source }: { source?: StudioSource }) {
  const { t } = useI18n();
  const session = useStudioSession(source);
  const {
    document,
    dialogue,
    jobs,
    nav,
    actions,
    select,
    submission,
    receipts,
    onSave,
    reference,
  } = session;
  const { board } = document;
  const { page } = nav;
  const top =
    page.kind === 'talk' ||
    page.kind === 'home' ||
    (page.kind === 'assets' && !page.target && !page.point && !page.reference);

  function content() {
    switch (page.kind) {
      case 'transfer':
      case 'movie':
      case 'trim':
      case 'playlist':
      case 'timeline':
      case 'scenes':
      case 'clip':
      case 'pickClip':
        return <StudioTimeline session={session} page={page} />;
      case 'remix':
        return <ReceiptRemix key={page.id} id={page.id} onApply={actions.editDraft} />;
      case 'review':
        return (
          <ReviewSubmission
            proposals={page.proposals}
            busy={submission.busy}
            onConfirm={async (orders) => {
              const next = await submission.submit(orders);
              if (!next) return false;
              if (nav.fromTimeline) nav.showTimeline();
              else if (nav.fromTalk) nav.showTab({ kind: 'talk' });
              else nav.showBoard();
              return true;
            }}
          />
        );
      case 'tasks':
        return (
          <TaskList
            jobs={jobs}
            onHistory={() => nav.push({ kind: 'history' })}
            onOpen={(intentId) => nav.push({ kind: 'take', intentId })}
          />
        );
      case 'compare':
        return (
          <VersionComparison
            board={board}
            receipts={receipts}
            startId={page.id}
            onOpen={actions.open}
            onClip={(fileId) => nav.push({ kind: 'clip', fileId })}
          />
        );
      case 'history':
        return <VideoHistory onOpen={(intentId) => nav.push({ kind: 'take', intentId })} />;
      case 'take':
        return <StudioTake session={session} intentId={page.intentId} fromList />;
      case 'talk':
        return (
          <DialogueComposer
            dialogue={dialogue}
            onChoose={() => nav.push({ kind: 'assets', reference: true })}
            onPreview={(i) =>
              nav.push({ kind: 'preview', reference: true, asset: dialogue.assets[i] })
            }
            onUse={(idea, prompt, edit) => {
              const next = placeIdea(board, receipts, nav.center(), dialogue.assets, idea, prompt);
              dialogue.clear();
              if (edit && next.focus) {
                actions.edit(next);
                nav.inspect(next.focus, 'video');
              } else actions.place(next);
            }}
          >
            <DialogueHistory
              nodes={board.nodes}
              receipts={receipts}
              tasks={jobs.tasks}
              onOpen={(node) => nav.inspect(node.id, 'video')}
              onReference={reference}
              onLocate={(node) => {
                select(node.id);
                nav.focus(node);
              }}
            />
          </DialogueComposer>
        );
      case 'home':
        return (
          <StudioHome
            busy={document.busy}
            onOpen={(fileId) =>
              document.open(fileId, (board) => {
                dialogue.clear();
                nav.open(board);
              })
            }
            currentTitle={document.baseFileId || document.dirty ? board.title : undefined}
            onResume={() => nav.showBoard()}
          />
        );

      case 'canvas':
      case 'nodes':
      case 'image':
      case 'add':
      case 'port':
      case 'connect':
        return <StudioCanvas session={session} page={page} />;
      case 'assets':
      case 'preview':
        return <StudioAssets session={session} page={page} />;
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
        if (node.run) return <StudioTake session={session} intentId={node.run.intentId} />;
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
            onChoose={(slot) => nav.push({ kind: 'assets', target: { id: node.id, ...slot } })}
          >
            <Button variant="secondary" onPress={nav.back}>
              <Button.Label>{t('common.done')}</Button.Label>
            </Button>
            <Button
              variant="secondary"
              onPress={() => {
                actions.edit(addScene(board, node));
                nav.showTimeline();
              }}
            >
              <Button.Label>{t('videoStudio.timeline')}</Button.Label>
            </Button>
            {node.recipe.mode === 'multishot' &&
            node.recipe.shots.length > 1 &&
            !node.recipe.inputs.length ? (
              <Button
                variant="ghost"
                onPress={() => {
                  actions.edit(separateShots(board, node));
                  nav.showTimeline();
                }}
              >
                <Button.Label>{t('videoStudio.separateShots')}</Button.Label>
              </Button>
            ) : null}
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
      safeArea={page.kind === 'assets' || page.kind === 'pickClip' ? 'sides' : 'sidesAndBottom'}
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
            value={page.kind === 'talk' ? 'talk' : page.kind === 'assets' ? 'assets' : 'home'}
            items={[
              { value: 'home', label: t('videoStudio.board') },
              { value: 'talk', label: t('navigation.chat') },
              { value: 'assets', label: t('videoStudio.assets') },
            ]}
            onValueChange={(kind) =>
              nav.showTab(
                kind === 'talk'
                  ? { kind: 'talk' }
                  : kind === 'home'
                    ? { kind: 'home' }
                    : { kind: 'assets' },
              )
            }
          />
        </PageContainer>
      ) : null}
    </PageContainer>
  );
}
