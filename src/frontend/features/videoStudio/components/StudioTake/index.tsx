import { Button } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

import { useRemoveVideoReceipt } from '../../hooks/useRemoveVideoReceipt';
import type { StudioSession } from '../../hooks/useStudioSession';
import type { StudioAsset } from '../../utils/assets';
import { recipeFromTask, restoreTask } from '../../utils/submission';
import { versionsFor } from '../../utils/versions';
import { ResultActions } from '../ResultActions';
import { TakeDetails } from '../TakeDetails';
import { VersionList } from '../VersionList';

export function StudioTake({
  session,
  intentId,
  fromList = false,
}: {
  session: Pick<
    StudioSession,
    | 'jobs'
    | 'document'
    | 'receipts'
    | 'loading'
    | 'refreshReceipt'
    | 'nav'
    | 'actions'
    | 'select'
    | 'sourceChat'
    | 'reference'
  >;
  intentId: string;
  fromList?: boolean;
}) {
  const { t } = useI18n();
  const {
    jobs,
    document: { board },
    receipts,
    loading,
    refreshReceipt,
    nav,
    actions,
    select,
  } = session;
  function resultActions(asset: StudioAsset) {
    return <ResultActions session={session} asset={asset} />;
  }

  const task = jobs.tasks.get(intentId);
  const receipt = receipts.get(intentId);
  const remove = useRemoveVideoReceipt(intentId, nav.back);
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
      remove={receipt?.kind === 'video' && !task?.active ? remove : undefined}
      onCopy={
        node
          ? () => actions.branch(node)
          : task
            ? () => actions.editDraft(recipeFromTask(task))
            : receipt?.kind === 'video'
              ? () => actions.remix(receipt)
              : undefined
      }
      onPreview={(asset) => nav.push({ kind: 'preview', asset })}
      siblings={
        node ? (
          <>
            {versionsFor(board, receipts, node.id).length > 1 ? (
              <Button
                variant="secondary"
                testID="video-compare"
                onPress={() => nav.push({ kind: 'compare', id: node.id })}
              >
                <Button.Label>{t('videoStudio.compare')}</Button.Label>
              </Button>
            ) : null}
            <VersionList board={board} node={node} onOpen={actions.open} />
          </>
        ) : null
      }
    >
      {resultActions}
    </TakeDetails>
  );
}
