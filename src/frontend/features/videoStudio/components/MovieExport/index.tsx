import {
  Button,
  ContentState,
  ProgressBar,
  Section,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ScrollPage } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useVideoExportReview } from '@/frontend/data/videos';
import { useI18n, type Translate } from '@/frontend/i18n';
import { VideoEditError } from '@/shared/contracts/videoEditing';
import { canvasSize, type VideoComposition } from '@/shared/data/types/videoEditing';

import type { useMovieExport } from '../../hooks/useMovieExport';
import { seconds } from '../../utils/recipe';

function explain(t: Translate, error: unknown) {
  if (error instanceof VideoEditError) {
    switch (error.code) {
      case 'client':
        return t('videoStudio.client');
      case 'range':
      case 'source':
        return t('filePreview.unavailable');
      case 'space':
        return t('videoStudio.lowSpace');
    }
  }
  return t('videoStudio.exportError');
}

export function MovieExport({
  input,
  title,
  movie,
  onReady,
}: {
  input: VideoComposition;
  title: string;
  movie: ReturnType<typeof useMovieExport>;
  onReady: (fileId: string) => void;
}) {
  const { t, format } = useI18n();
  const { toast } = useToast();
  const review = useVideoExportReview(input);
  const [failure, setFailure] = useState('');
  const [stopping, setStopping] = useState(false);
  const { width, height } = canvasSize(input);
  const size = (bytes: number) =>
    format.number(bytes / 1e6, {
      style: 'unit',
      unit: 'megabyte',
      maximumFractionDigits: 2,
    });
  async function save() {
    setFailure('');
    const result = await movie.run(input, title);
    if (result.status === 'completed') {
      toast.show({ label: t('videoStudio.movieSaved'), variant: 'success' });
      onReady(result.value.id);
    } else if (result.status === 'failed') {
      setFailure(explain(t, result.error));
    } else if (result.status === 'cancelled') {
      setStopping(false);
      void review.refetch();
    }
  }
  if (movie.busy)
    return (
      <ScrollPage gap="group">
        <ProgressBar
          percent={null}
          label={t(stopping ? 'videoStudio.stoppingExport' : 'videoStudio.exporting')}
        />
        <Typography.Description>{t('videoStudio.localExportHint')}</Typography.Description>
        <Button
          variant="secondary"
          disabled={stopping}
          onPress={() => {
            setStopping(true);
            movie.stop();
          }}
          testID="video-export-cancel"
        >
          <Button.Label>{t('common.cancel')}</Button.Label>
        </Button>
      </ScrollPage>
    );
  if (review.isFetching || review.isPending) return <ContentState.Loading />;
  if (review.error || !review.data)
    return (
      <ContentState.Error
        title={explain(t, review.error)}
        primaryAction={{ children: t('common.retry'), onPress: () => void review.refetch() }}
      />
    );
  const { availableBytes, estimatedBytes, hasAudio, durationMs } = review.data;
  return (
    <ScrollPage gap="group" testID="video-export-review">
      <Typography.Heading>{title}</Typography.Heading>
      <Section>
        <Section.Item
          label={t('videoStudio.timeline')}
          description={[
            format.number(input.clips.length),
            seconds(format, durationMs / 1000),
            t(hasAudio ? 'videoStudio.withSound' : 'videoStudio.silent'),
          ].join(' · ')}
        />
        <Section.Item
          label={t('painting.settings.param.resolution')}
          description={[
            'MP4',
            width + ' × ' + height,
            input.ratio,
            t(`videoStudio.${input.fit}`),
          ].join(' · ')}
        />
        <Section.Item label={t('videoStudio.estimatedSize')} description={size(estimatedBytes)} />
        {availableBytes !== null ? (
          <Section.Item label={t('diagnosis.fact.freeBytes')} description={size(availableBytes)} />
        ) : null}
      </Section>
      {availableBytes !== null && estimatedBytes * 2 > availableBytes ? (
        <Typography.Body tone="error">{t('videoStudio.lowSpace')}</Typography.Body>
      ) : null}
      <Typography.Description>{t('videoStudio.localExportHint')}</Typography.Description>
      {failure ? <Typography.Body tone="error">{failure}</Typography.Body> : null}
      <Button onPress={() => void save()} testID="video-export-confirm">
        <Button.Label>{t(failure ? 'common.retry' : 'videoStudio.exportMovie')}</Button.Label>
      </Button>
    </ScrollPage>
  );
}
