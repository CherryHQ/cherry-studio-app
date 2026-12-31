import {
  Button,
  Composer,
  ContentState,
  Section,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import {
  ContentStack,
  OverlayLayer,
  PageContainer,
  ScrollPage,
  useHeaderInset,
} from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useState } from 'react';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import {
  ComposerDock,
  ComposerSessionProvider,
  useComposerActions,
} from '@/frontend/components/Composer';
import { createReadyAttachmentDraft } from '@/frontend/components/Composer/utils/composerAttachments';
import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import {
  PaintingInputProvider,
  PaintingWorkspaceInput,
  usePaintingInputSession,
  type PaintingInputSubmission,
} from '@/frontend/components/PaintingInput';
import { paintingGenerationInput } from '@/frontend/components/PaintingInput/paintingGenerationInput';
import { usePaintingJobs } from '@/frontend/data/paintings/usePaintingJobs';
import { usePainting, useStartPaintingGeneration } from '@/frontend/data/paintings/usePaintings';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';

import type { StudioAsset } from '../../utils/assets';
import { AssetPoster } from '../AssetPoster';

type Place = (asset: StudioAsset) => void;

export function StudioPainting({
  prompt,
  sourceId,
  onPlace,
}: {
  prompt?: string;
  sourceId?: string;
  onPlace: Place;
}) {
  const { t } = useI18n();
  const inset = useHeaderInset(useHeaderHeight(), 'moduleStack');
  const source = useResolvedFile(sourceId);
  if (sourceId && source.isLoading) return <ContentState.Loading />;
  if (sourceId && !source.data?.entry.mediaType.startsWith('image/'))
    return <ContentState.Error title={t('filePreview.unavailable')} />;
  const attachments = source.data
    ? [createReadyAttachmentDraft(source.data, `file-entry:${source.data.entry.id}`)]
    : [];
  return (
    <ComposerSessionProvider initialDraft={prompt} initialAttachments={attachments}>
      <Composer.Expansion topInset={inset}>
        <PaintingInputProvider>
          <PaintingSession onPlace={onPlace} />
        </PaintingInputProvider>
      </Composer.Expansion>
    </ComposerSessionProvider>
  );
}

function PaintingSession({ onPlace }: { onPlace: Place }) {
  const { t } = useI18n();
  const { toast } = useToast();
  const composer = useComposerActions();
  const session = usePaintingInputSession();
  const [request, setRequest] = useState<PaintingInputSubmission>();
  const [id, setId] = useState<string>();
  const start = useStartPaintingGeneration();
  const action = useAsyncAction({ mode: 'drop' });
  if (id) return <PaintingOutput id={id} onPlace={onPlace} />;
  if (request) {
    const confirm = async () => {
      const result = await action.run(() => start(paintingGenerationInput(request)));
      if (result.status === 'failed')
        toast.show({ label: t('painting.input.generateFailed'), variant: 'danger' });
      if (result.status === 'completed') setId(result.value.paintingId);
    };
    const edit = () => {
      composer.editDraft(request.prompt);
      composer.restoreAttachments([...request.attachments]);
      session.applyParameterDraft(request.modelId, request.mode, request.paramValues);
      setRequest(undefined);
    };
    return (
      <ScrollPage gap="group">
        <Typography.Heading>{t('painting.input.generate')}</Typography.Heading>
        <Section>
          <Section.Item label={request.modelName} description={request.modelId} />
          <Section.Item
            label={t('painting.focus.info.prompt')}
            description={<Typography.Body selectable>{request.prompt}</Typography.Body>}
          />
          {request.attachments.map((item) => (
            <Section.Item key={item.id} label={item.name} />
          ))}
        </Section>
        <Typography.Body>{t('videoStudio.cost')}</Typography.Body>
        <Button loading={action.isRunning} onPress={confirm} testID="video-image-confirm">
          <Button.Label>{t('videoStudio.confirm')}</Button.Label>
        </Button>
        <Button variant="secondary" disabled={action.isRunning} onPress={edit}>
          <Button.Label>{t('common.edit')}</Button.Label>
        </Button>
      </ScrollPage>
    );
  }
  return (
    <ContentStack size="fill">
      <PageContainer>
        <Typography.Description>{t('videoStudio.imageHint')}</Typography.Description>
      </PageContainer>
      <OverlayLayer hidden={false}>
        <ComposerDock layoutMode="expandable-overlay" surface="page">
          <PageContainer gutter="none" maxWidth="reading">
            <PaintingWorkspaceInput
              onCancel={noop}
              status="idle"
              onRatioChange={noop}
              providerSetupReturnTo={destinations.videoStudio().pathname}
              placeholder={t('painting.home.placeholder')}
              onGenerate={async (input) => setRequest(input)}
            />
          </PageContainer>
        </ComposerDock>
      </OverlayLayer>
    </ContentStack>
  );
}

function PaintingOutput({ id, onPlace }: { id: string; onPlace: Place }) {
  const { t } = useI18n();
  const router = useRouter();
  const { activeByPaintingId, isLoading } = usePaintingJobs();
  const { data, isLoading: fetching } = usePainting(id);
  const files = data?.files.output ?? [];
  return (
    <ScrollPage gap="group">
      {files.length ? (
        files.map((fileId) => (
          <ContentStack key={fileId} gap="compact">
            <AssetPoster fileId={fileId} />
            <Button onPress={() => onPlace({ fileId, media: 'image', creationId: id })}>
              <Button.Label>{t('videoStudio.place')}</Button.Label>
            </Button>
          </ContentStack>
        ))
      ) : isLoading || fetching || activeByPaintingId.has(id) ? (
        <ContentState.Loading title={t('painting.status.generating')} />
      ) : (
        <ContentState.Error title={t('painting.input.generateFailed')} />
      )}
      <Button
        variant="secondary"
        onPress={() => router.push(destinations.painting({ paintingId: id }))}
      >
        <Button.Label>{t('navigation.paintings')}</Button.Label>
      </Button>
    </ScrollPage>
  );
}
function noop() {}
