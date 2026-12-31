import { Composer, useComposerExpansion } from '@cherrystudio/ui/components';
import {
  OverlayLayer,
  PageContainer,
  SideSafeFrame,
  useHeaderInset,
} from '@cherrystudio/ui/layout';
import { ProgressiveBlur } from '@cherrystudio/ui/materials';
import { useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useState } from 'react';

import { RouteHeader } from '@/frontend/appShell/header';
import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useHideFloatingDock } from '@/frontend/appShell/navigationShell/state';
import {
  ComposerDock,
  ComposerSessionProvider,
  useComposerPresentationSignals,
} from '@/frontend/components/Composer';
import {
  PaintingInputProvider,
  type PaintingInputSubmission,
  PaintingWorkspaceInput,
} from '@/frontend/components/PaintingInput';
import { paintingGenerationInput } from '@/frontend/components/PaintingInput/paintingGenerationInput';
import {
  SelectionProvider,
  useSelectionActions,
  useSelectionState,
} from '@/frontend/components/Selection';
import { useStartPaintingGeneration } from '@/frontend/data/paintings/usePaintings';
import { useI18n } from '@/frontend/i18n';

import { PaintingBoardList } from './components/PaintingBoardList';

/**
 * Drawings home (`/drawings`), the sidebar's paintings destination: templates
 * on top, every board below, and a composer whose first send starts a board.
 */
export function DrawingsScreen() {
  const headerHeight = useHeaderHeight();
  const topInset = useHeaderInset(headerHeight, 'moduleStack');

  return (
    <SelectionProvider>
      <ComposerSessionProvider>
        <Composer.Expansion topInset={topInset}>
          <PaintingInputProvider>
            <DrawingsScreenBody />
          </PaintingInputProvider>
        </Composer.Expansion>
      </ComposerSessionProvider>
    </SelectionProvider>
  );
}

function DrawingsScreenBody() {
  const { t } = useI18n();
  const router = useRouter();
  const startGeneration = useStartPaintingGeneration();
  const [dockHeight, setDockHeight] = useState(0);
  const { exitEditing } = useSelectionActions();
  const { isEditing, selectedIds } = useSelectionState();
  const expansion = useComposerExpansion();
  const isExpanded = Boolean(expansion?.state.isPresented);
  const { keyboardVisible } = useComposerPresentationSignals();
  const isPresentedSignal = expansion?.meta.isPresentedSignal;
  const editorMorphing = expansion?.meta.editorMorphing;
  const measureDock = useCallback(
    (height: number) => {
      if (isPresentedSignal?.get() || editorMorphing?.get() || keyboardVisible.get()) return;
      const next = Math.ceil(height);
      setDockHeight((current) => (current === next ? current : next));
    },
    [editorMorphing, isPresentedSignal, keyboardVisible],
  );
  useHideFloatingDock(isEditing);
  useFocusedBackPress(exitEditing, isEditing);
  const handleGenerate = useCallback(
    async (input: PaintingInputSubmission) => {
      const started = await startGeneration(paintingGenerationInput(input));
      router.push(destinations.painting({ paintingId: started.paintingId }));
    },
    [router, startGeneration],
  );

  return (
    <>
      <RouteHeader
        selection={isEditing ? { onExit: exitEditing, selectedCount: selectedIds.size } : undefined}
        title={t('navigation.paintings')}
        rightActions={[
          {
            key: 'video-studio',
            type: 'label',
            label: t('settings.provider.models.classification.videoGeneration'),
            onPress: () => router.push(destinations.videoStudio()),
            testID: 'drawings-video',
          },
        ]}
      />
      <SideSafeFrame>
        <ProgressiveBlur.Scope>
          <PaintingBoardList bottomInset={dockHeight} />
          <OverlayLayer hidden={isEditing}>
            <ComposerDock
              layoutMode="expandable-overlay"
              onHeightChange={measureDock}
              surface="page"
            >
              <PageContainer gutter="none" maxWidth={isExpanded ? 'full' : 'reading'}>
                <PaintingWorkspaceInput
                  onCancel={noop}
                  onGenerate={handleGenerate}
                  onRatioChange={noop}
                  placeholder={t('painting.home.placeholder')}
                  status="idle"
                />
              </PageContainer>
            </ComposerDock>
          </OverlayLayer>
        </ProgressiveBlur.Scope>
      </SideSafeFrame>
    </>
  );
}

function noop() {}

export { PaintingTemplateStageScreen } from './templates/PaintingTemplateStageScreen';
