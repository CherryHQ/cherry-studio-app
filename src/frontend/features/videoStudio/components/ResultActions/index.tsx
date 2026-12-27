import { Button } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';

import { useAddFileToChat } from '@/frontend/components/Composer/fileHandoff';
import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { useI18n } from '@/frontend/i18n';

import type { StudioSession } from '../../hooks/useStudioSession';
import { assetKind, type StudioAsset } from '../../utils/assets';

export function ResultActions({
  asset,
  session,
}: {
  asset: StudioAsset;
  session: Pick<StudioSession, 'nav' | 'reference' | 'sourceChat' | 'actions'>;
}) {
  const { t } = useI18n();
  const { sourceChat, nav, reference } = session;
  const { data } = useResolvedFile(asset.fileId);
  const valid = data && assetKind(data.entry.mediaType) === asset.media;
  const chat = useAddFileToChat(valid && asset.media === 'video' ? data : undefined, sourceChat);
  if (!valid) return null;
  return (
    <Inline gap="compact" wrap>
      <Button variant="secondary" onPress={() => reference(asset)}>
        <Button.Label>{t('videoStudio.reference')}</Button.Label>
      </Button>
      {asset.media === 'video' ? (
        <>
          <Button
            variant="secondary"
            onPress={() => session.actions.follow(asset, 'extend')}
            testID="video-extend"
          >
            <Button.Label>{t('videoStudio.mode.extend')}</Button.Label>
          </Button>
          <Button
            variant="secondary"
            onPress={() => session.actions.follow(asset, 'edit')}
            testID="video-edit-source"
          >
            <Button.Label>{t('videoStudio.mode.edit')}</Button.Label>
          </Button>
          <Button
            variant="secondary"
            onPress={() => nav.push({ kind: 'clip', fileId: asset.fileId })}
            testID="video-use-clip"
          >
            <Button.Label>{t('videoStudio.timeline')}</Button.Label>
          </Button>
        </>
      ) : null}
      {chat.returnsToSourceChat ? (
        <Button
          variant="secondary"
          disabled={chat.isResolving}
          onPress={() => nav.leave(chat.add)}
          testID="video-chat-return"
        >
          <Button.Label>{t('fileViewer.addToChat')}</Button.Label>
        </Button>
      ) : null}
    </Inline>
  );
}
