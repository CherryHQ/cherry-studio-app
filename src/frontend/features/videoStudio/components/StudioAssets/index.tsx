import { Button } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';
import { inputKind } from '@/shared/data/types/videoBoard';

import type { StudioPage } from '../../hooks/useStudioNavigation';
import type { StudioSession } from '../../hooks/useStudioSession';
import { mediaForNode } from '../../utils/links';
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
  const {
    jobs,
    document: { board },
    receipts,
    nav,
    actions,
    select,
    reference,
  } = session;

  const selecting = !!(page.target || page.reference);
  const choose = page.reference ? reference : actions.choose;
  const label = page.reference
    ? t('videoStudio.reference')
    : page.target
      ? [
          page.target.replaceFileId && t('videoStudio.replace'),
          t(`videoStudio.role.${page.target.role}`),
        ]
          .filter(Boolean)
          .join(' · ')
      : t('videoStudio.place');
  switch (page.kind) {
    case 'assets':
      return (
        <AssetBrowser
          filter={page.target ? inputKind(page.target.role) : undefined}
          onChoose={choose}
          chooseLabel={label}
          onPreview={(asset) => nav.push({ ...page, kind: 'preview', asset })}
        />
      );
    case 'preview': {
      const existing =
        !selecting &&
        board.nodes.find((n) => mediaForNode(n, receipts)?.fileId === page.asset.fileId);
      return (
        <AssetDetail
          asset={page.asset}
          onFrame={page.target ? undefined : (asset) => nav.push({ ...page, asset })}
          onRemix={
            selecting ? undefined : (receipt) => actions.remix(receipt, jobs.tasks.get(receipt.id))
          }
        >
          {!selecting ? <ResultActions session={session} asset={page.asset} /> : null}
          <Button
            onPress={() => {
              if (existing) {
                select(existing.id);
                nav.focus(existing);
              } else choose(page.asset);
            }}
          >
            <Button.Label>{existing ? t('videoStudio.locate') : label}</Button.Label>
          </Button>
        </AssetDetail>
      );
    }
  }
}
