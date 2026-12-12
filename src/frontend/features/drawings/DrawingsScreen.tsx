import { Composer, useComposerExpansion } from '@cherrystudio/ui/components';
import { CONTENT_WIDTH_CLASSES } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RouteHeader } from '@/frontend/appShell/header';
import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { useHideFloatingDock } from '@/frontend/appShell/navigationShell/state';
import {
  ComposerDock,
  ComposerSessionProvider,
  useComposerPresentationState,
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

import { PaintingBoardList } from './components/PaintingBoardList';

/**
 * Drawings home (`/drawings`), the sidebar's paintings destination: templates
 * on top, every board below, and a composer whose first send starts a board.
 */
export function DrawingsScreen() {
  return (
    <SelectionProvider>
      <ComposerSessionProvider>
        <Composer.Expansion>
          <PaintingInputProvider>
            <DrawingsScreenBody />
          </PaintingInputProvider>
        </Composer.Expansion>
      </ComposerSessionProvider>
    </SelectionProvider>
  );
}

function DrawingsScreenBody() {
  const { t } = useTranslation();
  const router = useRouter();
  const { left, right } = useSafeAreaInsets();
  const startGeneration = useStartPaintingGeneration();
  const [dockHeight, setDockHeight] = useState(0);
  const { exitEditing } = useSelectionActions();
  const { isEditing, selectedIds } = useSelectionState();
  const expansion = useComposerExpansion();
  const isExpanded = Boolean(expansion?.state.isPresented);
  const { isEditing: isComposerEditing } = useComposerPresentationState();
  const measureDock = useCallback(
    (height: number) => {
      if (isExpanded || isComposerEditing) return;
      const next = Math.ceil(height);
      setDockHeight((current) => (current === next ? current : next));
    },
    [isComposerEditing, isExpanded],
  );
  useHideFloatingDock(isExpanded || isEditing);
  useFocusedBackPress(exitEditing, isEditing);
  const handleGenerate = useCallback(
    async (input: PaintingInputSubmission) => {
      const started = await startGeneration(paintingGenerationInput(input));
      router.push({ params: { paintingId: started.paintingId }, pathname: '/paintings' });
    },
    [router, startGeneration],
  );

  return (
    <>
      <RouteHeader
        selection={isEditing ? { onExit: exitEditing, selectedCount: selectedIds.size } : undefined}
        title={t('navigation.paintings')}
      />
      {/* Margins, not padding: the dock is absolutely placed and would otherwise reach under a
          side safe area, such as the status bar down an iPhone Duo's trailing edge. */}
      <View className="flex-1" style={{ marginLeft: left, marginRight: right }}>
        <PaintingBoardList bottomInset={dockHeight} />
        <View
          accessibilityElementsHidden={isEditing}
          importantForAccessibility={isEditing ? 'no-hide-descendants' : 'auto'}
          pointerEvents={isEditing ? 'none' : 'box-none'}
          className="absolute inset-0"
          style={{ opacity: isEditing ? 0 : 1 }}
        >
          <ComposerDock layoutMode="expandable" onHeightChange={measureDock}>
            <View className={isExpanded ? 'w-full' : `mx-auto ${CONTENT_WIDTH_CLASSES.reading}`}>
              <PaintingWorkspaceInput
                onCancel={noop}
                onGenerate={handleGenerate}
                onRatioChange={noop}
                placeholder={t('painting.home.placeholder')}
                status="idle"
              />
            </View>
          </ComposerDock>
        </View>
      </View>
    </>
  );
}

function noop() {}
