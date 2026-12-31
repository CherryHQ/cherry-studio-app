import { Button, useAlert } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';
import type { Creation } from '@/shared/data/types/creation';
import { inputKind } from '@/shared/data/types/videoBoard';

import type { StudioPage } from '../../hooks/useStudioNavigation';
import type { StudioSession } from '../../hooks/useStudioSession';
import { mediaForNode } from '../../utils/links';
import { recipeFromReceipt, recipeFromTask } from '../../utils/submission';
import { AssetBrowser } from '../AssetBrowser';
import { AssetDetail } from '../AssetDetail';
import { ResultActions } from '../ResultActions';

export function StudioAssets({
  session,
  page,
}: {
  session: Pick<
    StudioSession,
    'document' | 'jobs' | 'nav' | 'receipts' | 'actions' | 'select' | 'sourceChat' | 'reference'
  >;
  page: Extract<StudioPage, { kind: 'assets' | 'preview' }>;
}) {
  const { t } = useI18n();
  const { alert } = useAlert();
  const {
    jobs,
    document: { board },
    receipts,
    nav,
    actions,
    select,
    reference,
  } = session;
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

  switch (page.kind) {
    case 'assets':
      return (
        <AssetBrowser
          filter={page.target ? inputKind(page.target.role) : undefined}
          onChoose={page.reference ? reference : actions.choose}
          chooseLabel={
            page.reference
              ? t('videoStudio.reference')
              : page.target
                ? t(`videoStudio.role.${page.target.role}`)
                : t('videoStudio.place')
          }
          onPreview={(asset) => nav.push({ ...page, kind: 'preview', asset })}
        />
      );
    case 'preview': {
      const existing = board.nodes.find(
        (n) => mediaForNode(n, receipts)?.fileId === page.asset.fileId,
      );
      return (
        <AssetDetail
          asset={page.asset}
          onFrame={page.target ? undefined : (asset) => nav.push({ kind: 'preview', asset })}
          onRemix={page.target || page.reference ? undefined : remix}
        >
          {!page.target ? <ResultActions session={session} asset={page.asset} /> : null}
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
  }
}
