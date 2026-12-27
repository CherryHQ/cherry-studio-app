import {
  Button,
  ContentState,
  Section,
  Switch,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ScrollPage } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { shareFile } from '@/frontend/appShell/fileExport';
import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { useBackendModule } from '@/frontend/data';
import { useTransferReview } from '@/frontend/data/videos';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';
import type { TransferMember } from '@/shared/contracts/videoTransfer';
import type { VideoComposition } from '@/shared/data/types/videoEditing';

import { AssetPoster } from '../AssetPoster';

function TransferItem({ member }: { member: TransferMember }) {
  const { format } = useI18n();
  const { entry } = useResolvedFile(member.fileId);
  return (
    <Section.Item
      label={member.name}
      description={[
        entry?.filename,
        format.number(member.size / 1e6, {
          style: 'unit',
          unit: 'megabyte',
          maximumFractionDigits: 2,
        }),
      ]
        .filter(Boolean)
        .join(' · ')}
      trailing={
        member.mediaType.startsWith('audio/') ? undefined : <AssetPoster fileId={member.fileId} />
      }
    />
  );
}

const options = ['originals', 'prompts', 'references'] as const;
export function ShareEditList({ composition }: { composition: VideoComposition }) {
  const { t, format } = useI18n();
  const { toast } = useToast();
  const [include, setInclude] = useState({ originals: false, prompts: false, references: false });
  const request = { ...include, composition };
  const review = useTransferReview(request);
  const transfer = useBackendModule('videoTransfer');
  const action = useAsyncAction({ mode: 'drop' });
  const preview = review.isFetching || review.error ? undefined : review.data;
  async function share() {
    if (!preview) return;
    const result = await action.run(async ({ signal }) => {
      let release: (() => void) | undefined;
      try {
        await shareFile(
          async () => {
            const artifact = await transfer.prepare(request, preview, signal);
            release = artifact.release;
            return artifact.file;
          },
          { signal, watermark: { kind: 'none' } },
        );
      } finally {
        release?.();
      }
    });
    if (result.status === 'failed') {
      toast.show({ label: t('videoStudio.transferError'), variant: 'danger' });
      void review.refetch();
    }
  }
  return (
    <ScrollPage gap="group" testID="video-transfer">
      <Typography.Body>{t('videoStudio.transferHint')}</Typography.Body>
      <Section>
        {options.map((key) => (
          <Section.Item
            key={key}
            label={t(`videoStudio.include.${key}`)}
            trailing={
              <Switch
                accessibilityLabel={t(`videoStudio.include.${key}`)}
                disabled={action.isRunning}
                value={include[key]}
                onValueChange={(value) => setInclude({ ...include, [key]: value })}
              />
            }
          />
        ))}
      </Section>
      {review.error ? (
        <ContentState.Error
          title={t('videoStudio.transferError')}
          primaryAction={{ children: t('common.retry'), onPress: () => void review.refetch() }}
        />
      ) : preview ? (
        <>
          {preview.omittedPrompts ? (
            <Typography.Description>
              {[t('videoStudio.omittedPrompts'), format.number(preview.omittedPrompts)].join(' · ')}
            </Typography.Description>
          ) : null}
          {preview.members.length ? (
            <Section title={t('videoStudio.fullFiles')}>
              {preview.members.map((member) => (
                <TransferItem key={member.name} member={member} />
              ))}
            </Section>
          ) : null}
          <Typography.Body selectable>{preview.json}</Typography.Body>
          <Button
            loading={action.isRunning}
            onPress={() => void share()}
            testID="video-transfer-share"
          >
            <Button.Label>
              {[t('common.share'), preview.members.length ? 'ZIP' : 'JSON'].join(' · ')}
            </Button.Label>
          </Button>
        </>
      ) : (
        <ContentState.Loading />
      )}
    </ScrollPage>
  );
}
