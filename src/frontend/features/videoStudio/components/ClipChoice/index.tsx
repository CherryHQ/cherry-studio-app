import { Button, ContentState, Typography } from '@cherrystudio/ui/components';

import { useVideoSources } from '@/frontend/data/videos';
import { useI18n } from '@/frontend/i18n';
import { VideoEditError } from '@/shared/contracts/videoEditing';
import type { BoardClip, BoardSequenceItem } from '@/shared/data/types/videoBoard';

import { seconds } from '../../utils/recipe';
import { fullClip, isClip } from '../../utils/storyboard';
import { AssetDetail } from '../AssetDetail';

export function ClipChoice({
  fileId,
  previous,
  onUse,
  onTrim,
}: {
  fileId: string;
  previous?: BoardSequenceItem;
  onTrim: () => void;
  onUse: (clip: BoardClip) => void;
}) {
  const { t, format } = useI18n();
  const { sources, errors, refresh } = useVideoSources([fileId]);
  const source = sources.get(fileId);
  const error = errors.get(fileId);
  if (error)
    return (
      <ContentState.Error
        title={t(
          error instanceof VideoEditError && error.code === 'client'
            ? 'videoStudio.client'
            : 'filePreview.unavailable',
        )}
        primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
      />
    );
  if (!source) return <ContentState.Loading />;
  const retain =
    previous && isClip(previous) && previous.outMs <= source.durationMs ? previous : undefined;
  return (
    <AssetDetail asset={{ fileId, media: 'video' }}>
      <Typography.Description>
        {[
          format.number(source.width) + ' × ' + format.number(source.height),
          seconds(format, source.durationMs / 1000),
        ].join(' · ')}
      </Typography.Description>
      <Button onPress={() => onUse(fullClip(source, previous))} testID="video-clip-accept">
        <Button.Label>{t('videoStudio.useClip')}</Button.Label>
      </Button>
      <Button variant="secondary" onPress={onTrim}>
        <Button.Label>{t('videoStudio.trim')}</Button.Label>
      </Button>
      {retain ? (
        <Button variant="secondary" onPress={() => onUse({ ...retain, fileId })}>
          <Button.Label>
            {[
              t('videoStudio.keepRange'),
              seconds(format, retain.inMs / 1000) + ' – ' + seconds(format, retain.outMs / 1000),
            ].join(' · ')}
          </Button.Label>
        </Button>
      ) : null}
    </AssetDetail>
  );
}
