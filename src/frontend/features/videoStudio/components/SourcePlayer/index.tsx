import {
  Button,
  VideoPreview,
  useToast,
  type VideoPreviewHandle,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useRef, type ReactNode } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { usePageVisibility } from '@/frontend/hooks/usePageVisibility';
import { useI18n } from '@/frontend/i18n';
import type { ResolvedFile } from '@/shared/contracts/file';

import type { StudioAsset } from '../../utils/assets';

export function SourcePlayer({
  source,
  fallback,
  onFrame,
}: {
  source: ResolvedFile;
  fallback: ReactNode;
  onFrame?: (asset: StudioAsset) => void;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const { isVisible } = usePageVisibility();
  const editor = useBackendModule('videoEditing');
  const action = useAsyncAction({ mode: 'drop', resetKey: source.entry.id });
  const player = useRef<VideoPreviewHandle>(null);
  async function capture() {
    const position = player.current?.freeze();
    if (position === undefined) {
      toast.show({ label: t('fileViewer.previewFailed'), variant: 'warning' });
      return;
    }
    const result = await action.run(({ signal }) =>
      editor.frame(source.entry.id, position, signal),
    );
    if (result.status === 'completed') onFrame?.({ media: 'image', fileId: result.value.id });
    if (result.status === 'failed')
      toast.show({ label: t('videoStudio.captureError'), variant: 'danger' });
  }
  return (
    <ContentStack gap="compact">
      <VideoPreview
        uri={source.uri}
        ref={player}
        suspended={!isVisible}
        accessibilityLabel={source.entry.filename}
        fallback={fallback}
      />
      {onFrame ? (
        <Button
          variant="secondary"
          onPress={() => void capture()}
          loading={action.isRunning}
          testID="video-capture"
        >
          <Button.Label>{t('videoStudio.capture')}</Button.Label>
        </Button>
      ) : null}
    </ContentStack>
  );
}
