import {
  Button,
  ContentState,
  ProgressBar,
  Typography,
  VideoPreview,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, ScrollPage } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { useVideoSources } from '@/frontend/data/videos';
import { usePageVisibility } from '@/frontend/hooks/usePageVisibility';
import { useI18n } from '@/frontend/i18n';
import type { VideoBoard } from '@/shared/data/types/videoBoard';
import { canvasSize, clipDuration, type VideoLayout } from '@/shared/data/types/videoEditing';

import { seconds } from '../../utils/recipe';
import { isClip } from '../../utils/storyboard';
import { layoutFor, playableSequence, type PlayableScene } from '../../utils/timeline';

function Segment({
  scene,
  layout,
  paused,
  onEnd,
}: {
  scene: PlayableScene;
  layout: VideoLayout;
  paused: boolean;
  onEnd: () => void;
}) {
  const { t, format } = useI18n();
  const { isVisible } = usePageVisibility();
  const { clip, source } = scene;
  const { data, isLoading } = useResolvedFile(clip.fileId);
  const [time, setTime] = useState(0);
  const duration = clipDuration(clip);
  if (isLoading) return <ContentState.Loading />;
  if (!data) return <ContentState.Error title={t('filePreview.unavailable')} />;
  return (
    <ContentStack gap="compact">
      <VideoPreview
        uri={data.uri}
        accessibilityLabel={source.filename}
        layout={{ ...canvasSize(layout), fit: layout.fit }}
        segment={{
          ...clip,
          paused,
          onEnd: () => {
            setTime(duration);
            onEnd();
          },
        }}
        suspended={!isVisible}
        onPosition={(ms) => setTime(Math.floor((ms - clip.inMs) / 200) * 200)}
        fallback={<Typography.Body tone="error">{t('fileViewer.previewFailed')}</Typography.Body>}
      />
      <ProgressBar
        label={[seconds(format, time / 1000), seconds(format, duration / 1000)].join(' / ')}
        percent={Math.round((100 * time) / duration)}
      />
    </ContentStack>
  );
}

export function Playlist({ board, layout }: { board: VideoBoard; layout?: VideoLayout }) {
  const { t, format } = useI18n();
  const { sources, isLoading, refresh } = useVideoSources(
    board.sequence.filter(isClip).map((clip) => clip.fileId),
  );
  const scenes = playableSequence(board, sources);
  const [playhead, setPlayhead] = useState({ id: '', pass: 0, paused: false, ended: false });
  const active = Math.max(
    0,
    scenes.findIndex((scene) => scene.clip.id === playhead.id),
  );
  if (isLoading) return <ContentState.Loading />;
  if (!scenes.length)
    return (
      <ContentState.Error
        title={t('filePreview.unavailable')}
        primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
      />
    );
  function jump(index: number) {
    setPlayhead({
      id: scenes[index].clip.id,
      pass: playhead.pass + 1,
      paused: false,
      ended: false,
    });
  }
  function advance() {
    const next = scenes[active + 1];
    setPlayhead((current) => {
      if (current.pass !== playhead.pass) return current;
      return next
        ? { id: next.clip.id, pass: current.pass + 1, paused: false, ended: false }
        : { ...current, ended: true };
    });
  }
  const included = new Set(scenes.map((scene) => scene.index));
  const skipped = board.sequence.flatMap((_, i) => (included.has(i) ? [] : [format.number(i + 1)]));
  const selected = scenes[active];
  const title = (scene: PlayableScene) =>
    [t('videoStudio.shot'), format.number(scene.index + 1)].join(' ');
  return (
    <ScrollPage gap="group" testID="video-playlist">
      <Typography.Heading>{title(selected)}</Typography.Heading>
      <Segment
        key={selected.clip.id + playhead.pass}
        scene={selected}
        layout={layout ?? layoutFor(scenes[0].source)}
        paused={playhead.paused}
        onEnd={advance}
      />
      <Button
        onPress={() =>
          playhead.ended ? jump(0) : setPlayhead({ ...playhead, paused: !playhead.paused })
        }
      >
        <Button.Label>
          {t(
            playhead.ended
              ? 'videoStudio.replay'
              : playhead.paused
                ? 'videoStudio.play'
                : 'videoStudio.pause',
          )}
        </Button.Label>
      </Button>
      {skipped.length ? (
        <Typography.Description>
          {[t('videoStudio.skipped'), skipped.join(', ')].join(' · ')}
        </Typography.Description>
      ) : null}
      <Inline gap="compact" wrap>
        {scenes.map((scene, index) => (
          <Button
            key={scene.clip.id}
            variant={active === index ? 'default' : 'secondary'}
            onPress={() => jump(index)}
          >
            <Button.Label>
              {[title(scene), seconds(format, clipDuration(scene.clip) / 1000)].join(' · ')}
            </Button.Label>
          </Button>
        ))}
      </Inline>
    </ScrollPage>
  );
}
