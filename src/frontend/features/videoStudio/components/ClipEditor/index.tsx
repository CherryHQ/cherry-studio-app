import {
  Button,
  ContentState,
  Section,
  Slider,
  Switch,
  Typography,
  VideoPreview,
  useToast,
  type VideoPreviewHandle,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, ScrollPage } from '@cherrystudio/ui/layout';
import { useRef, useState } from 'react';

import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { useVideoSources } from '@/frontend/data/videos';
import { usePageVisibility } from '@/frontend/hooks/usePageVisibility';
import { useI18n } from '@/frontend/i18n';
import { VideoEditError, type VideoSource } from '@/shared/contracts/videoEditing';
import type { BoardClip, BoardSequenceItem } from '@/shared/data/types/videoBoard';
import { clipDuration } from '@/shared/data/types/videoEditing';

import { seconds } from '../../utils/recipe';
import { fullClip, isClip } from '../../utils/storyboard';
import { setBoundary } from '../../utils/timeline';

type Props = {
  fileId: string;
  previous?: BoardSequenceItem;
  onCommit: (clip: BoardClip, splitAt?: number) => void;
};

export function ClipEditor(props: Props) {
  const { t } = useI18n();
  const { sources, errors, refresh } = useVideoSources([props.fileId]);
  const file = useResolvedFile(props.fileId);
  const error = errors.get(props.fileId);
  const source = sources.get(props.fileId);
  if (error || (!file.data && !file.isLoading))
    return (
      <ContentState.Error
        title={t(
          error instanceof VideoEditError && error.code === 'client'
            ? 'videoStudio.client'
            : 'filePreview.unavailable',
        )}
        primaryAction={{
          children: t('common.retry'),
          onPress: () => {
            void refresh();
            void file.refetch();
          },
        }}
      />
    );
  if (!source || !file.data) return <ContentState.Loading />;
  return <TrimControls {...props} source={source} uri={file.data.uri} />;
}

function TrimControls({
  previous,
  source,
  uri,
  onCommit,
}: Props & { source: VideoSource; uri: string }) {
  const { t, format } = useI18n();
  const { toast } = useToast();
  const { isVisible } = usePageVisibility();
  const player = useRef<VideoPreviewHandle>(null);
  const current =
    previous &&
    isClip(previous) &&
    previous.fileId === source.fileId &&
    previous.outMs <= source.durationMs
      ? previous
      : undefined;
  const [clip, setClip] = useState(() => current ?? fullClip(source, previous));
  const [watching, setWatching] = useState(false);
  function change(value: BoardClip) {
    setWatching(false);
    setClip(value);
  }
  function divide() {
    const point = player.current?.freeze();
    if (point === undefined || point <= clip.inMs || point >= clip.outMs) {
      setWatching(false);
      toast.show({ label: t('videoStudio.splitHint'), variant: 'warning' });
      return;
    }
    onCommit(clip, point);
  }
  return (
    <ScrollPage gap="group" testID="video-trim-editor">
      <ContentStack gap="compact">
        <VideoPreview
          ref={player}
          uri={uri}
          accessibilityLabel={source.filename}
          suspended={!isVisible}
          segment={watching ? { ...clip, onEnd: () => setWatching(false) } : undefined}
          fallback={<Typography.Body tone="error">{t('fileViewer.previewFailed')}</Typography.Body>}
        />
        <Inline justify="between" gap="compact" wrap>
          <Typography.Body>{seconds(format, clipDuration(clip) / 1000)}</Typography.Body>
          <Button size="sm" variant="secondary" onPress={() => setWatching(!watching)}>
            <Button.Label>
              {t(watching ? 'videoStudio.original' : 'videoStudio.previewTrim')}
            </Button.Label>
          </Button>
        </Inline>
      </ContentStack>
      {(['inMs', 'outMs'] as const).map((key) => {
        const label = t(key === 'inMs' ? 'videoStudio.start' : 'videoStudio.end');
        return (
          <ContentStack key={key} gap="compact">
            <Inline justify="between">
              <Typography.Compact>{label}</Typography.Compact>
              <Typography.Description format="numeric">
                {seconds(format, clip[key] / 1000)}
              </Typography.Description>
            </Inline>
            <Slider
              accessibilityLabel={label}
              min={0}
              max={source.durationMs}
              value={clip[key]}
              step={1}
              testID={`video-trim-${key}`}
              onValueChange={(value) => change(setBoundary(clip, key, value, source.durationMs))}
            />
          </ContentStack>
        );
      })}
      {source.hasAudio ? (
        <Section>
          <Section.Item
            label={t('videoStudio.mute')}
            trailing={
              <Switch
                accessibilityLabel={t('videoStudio.mute')}
                value={clip.muted}
                onValueChange={(muted) => change({ ...clip, muted })}
              />
            }
          />
        </Section>
      ) : null}
      <ContentStack gap="compact">
        <Button onPress={() => onCommit(clip)} testID="video-trim-done">
          <Button.Label>{t('common.done')}</Button.Label>
        </Button>
        {current ? (
          <Button variant="secondary" onPress={divide} testID="video-trim-split">
            <Button.Label>{t('videoStudio.split')}</Button.Label>
          </Button>
        ) : null}
        <Button
          variant="ghost"
          onPress={() => change({ ...clip, inMs: 0, outMs: source.durationMs })}
        >
          <Button.Label>{t('painting.settings.reset')}</Button.Label>
        </Button>
      </ContentStack>
    </ScrollPage>
  );
}
