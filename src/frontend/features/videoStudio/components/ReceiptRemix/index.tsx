import { Button, ContentState, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline, ScrollPage } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { useQuery } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import type { VideoInput } from '@/shared/data/types/video';
import type { VideoRecipe } from '@/shared/data/types/videoBoard';

import { assetKind } from '../../utils/assets';
import { rolesFor } from '../../utils/board';
import { remixRecipe, toggleReceiptInput } from '../../utils/remix';
import { AssetPoster } from '../AssetPoster';

function InputChoice({
  fileId,
  selected,
  onSelect,
}: {
  fileId: string;
  selected: VideoInput[];
  onSelect(value: VideoInput[]): void;
}) {
  const { t } = useI18n();
  const { data, isLoading } = useResolvedFile(fileId);
  const media = data && assetKind(data.entry.mediaType);
  if (isLoading) return <ContentState.Loading />;
  if (!media || !data)
    return <Typography.Description>{t('filePreview.unavailable')}</Typography.Description>;
  return (
    <ContentStack gap="compact">
      <Inline gap="item">
        {media === 'audio' ? null : <AssetPoster fileId={fileId} />}
        <ContentStack size="remaining">
          <Typography.Compact emphasis="medium">{data.entry.filename}</Typography.Compact>
        </ContentStack>
      </Inline>
      <Inline gap="compact" wrap>
        {rolesFor(media).map((role) => {
          const next = toggleReceiptInput(selected, { fileId, role });
          const chosen = selected.some((item) => item.fileId === fileId && item.role === role);
          return (
            <Button
              key={role}
              size="sm"
              variant={chosen ? 'default' : 'secondary'}
              disabled={!next}
              onPress={() => next && onSelect(next)}
            >
              <Button.Label>
                {[
                  t(`videoStudio.role.${role}`),
                  chosen ? t('videoStudio.selectedVersion') : undefined,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Button.Label>
            </Button>
          );
        })}
      </Inline>
    </ContentStack>
  );
}

export function ReceiptRemix({ id, onApply }: { id: string; onApply(recipe: VideoRecipe): void }) {
  const { t } = useI18n();
  const { data, isLoading, refetch } = useQuery('/creations/:id', {
    params: { id },
    staleTime: 0,
  });
  const [selected, setSelected] = useState<VideoInput[]>([]);
  if (isLoading) return <ContentState.Loading />;
  if (!data || data.kind !== 'video')
    return (
      <ContentState.Error
        title={t('filePreview.unavailable')}
        primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
      />
    );
  const recipe = remixRecipe(data, selected);
  return (
    <ScrollPage gap="group" testID="video-remix-inputs">
      <Typography.Body selectable>{data.prompt}</Typography.Body>
      <Typography.Description>{t('videoStudio.rolesMissing')}</Typography.Description>
      {data.files.input.map((fileId) => (
        <InputChoice key={fileId} fileId={fileId} selected={selected} onSelect={setSelected} />
      ))}
      {selected.length ? (
        <Button variant="ghost" onPress={() => setSelected([])}>
          <Button.Label>{t('common.clear')}</Button.Label>
        </Button>
      ) : null}
      <Button
        disabled={!recipe}
        onPress={() => recipe && onApply(recipe)}
        testID="video-remix-apply"
      >
        <Button.Label>
          {t(selected.length ? 'videoStudio.adjust' : 'videoStudio.textOnly')}
        </Button.Label>
      </Button>
    </ScrollPage>
  );
}
