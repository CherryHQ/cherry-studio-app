import { Button, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';

import { useVideoSources } from '@/frontend/data/videos';
import { useI18n } from '@/frontend/i18n';
import type { VideoBoard } from '@/shared/data/types/videoBoard';
import {
  VideoLayoutSchema,
  type VideoComposition,
  type VideoLayout,
} from '@/shared/data/types/videoEditing';

import { isClip } from '../../utils/storyboard';
import { deliveryPlan } from '../../utils/timeline';
import { StudioChoice } from '../StudioChoice';

export function TimelineOutput({
  board,
  onChange,
  onPreview,
  onExport,
  onTransfer,
}: {
  board: VideoBoard;
  onChange: (layout: VideoLayout) => void;
  onPreview: () => void;
  onExport: (value: VideoComposition) => void;
  onTransfer: (value: VideoComposition) => void;
}) {
  const { t, format } = useI18n();
  const clips = board.sequence.filter(isClip);
  const { sources, errors, refresh, isLoading } = useVideoSources(clips.map((clip) => clip.fileId));
  if (!clips.length) return null;
  const { scenes, layout, missing, composition } = deliveryPlan(board, sources);
  const complete = !isLoading && !!composition;
  return (
    <ContentStack gap="compact">
      {layout ? (
        <Section>
          <StudioChoice
            title={t('painting.settings.param.aspectRatio')}
            value={layout.ratio}
            values={VideoLayoutSchema.shape.ratio.options}
            onSelect={(ratio) => {
              if (ratio) onChange({ ...layout, ratio });
            }}
          />
          <StudioChoice
            title={t('painting.settings.param.resolution')}
            value={layout.resolution}
            values={VideoLayoutSchema.shape.resolution.options}
            onSelect={(resolution) => {
              if (resolution) onChange({ ...layout, resolution });
            }}
          />
          <StudioChoice
            title={t('videoStudio.fitMode')}
            value={layout.fit}
            values={VideoLayoutSchema.shape.fit.options}
            label={(value) => t(`videoStudio.${value}`)}
            onSelect={(fit) => {
              if (fit) onChange({ ...layout, fit });
            }}
          />
        </Section>
      ) : null}
      {!isLoading && missing.length ? (
        <Typography.Description>
          {[
            t('videoStudio.completeShots'),
            missing.map((index) => format.number(index)).join(', '),
          ].join(' · ')}
        </Typography.Description>
      ) : null}
      {errors.size ? (
        <Button variant="ghost" onPress={() => void refresh()}>
          <Button.Label>{t('common.retry')}</Button.Label>
        </Button>
      ) : null}
      <Button
        variant="secondary"
        disabled={!scenes.length || isLoading}
        onPress={onPreview}
        testID="video-preview-sequence"
      >
        <Button.Label>{t('videoStudio.playlist')}</Button.Label>
      </Button>
      <Button
        disabled={!complete}
        loading={isLoading}
        onPress={() => {
          if (composition && complete) onExport(composition);
        }}
        testID="video-export-open"
      >
        <Button.Label>{t('videoStudio.exportMovie')}</Button.Label>
      </Button>
      {complete && composition ? (
        <Button
          variant="ghost"
          onPress={() => onTransfer(composition)}
          testID="video-transfer-open"
        >
          <Button.Label>{t('videoStudio.transfer')}</Button.Label>
        </Button>
      ) : null}
    </ContentStack>
  );
}
