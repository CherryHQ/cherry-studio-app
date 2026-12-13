/* oxlint-disable react/style-prop-object -- Expo StatusBar style is a string union. */
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  Button,
  Composer,
  ContentState,
  getComposerKeyboardStickyOffset,
  ImageGenerationLoader,
  Surface,
  useAlert,
  useComposerExpansion,
  useToast,
  Typography,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { EdgeScrim } from '@cherrystudio/ui/materials';
import * as Clipboard from 'expo-clipboard';
import { Stack, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScopedTheme, useResolveClassNames, useUniwind } from 'uniwind';

import {
  feedbackFailureContext,
  feedbackTimestamp,
  useFeedbackActions,
  useFeedbackSource,
  type FeedbackContextInput,
} from '@/frontend/appShell/feedback';
import { usePaneChrome } from '@/frontend/appShell/layout';
import { useShareFiles } from '@/frontend/appShell/sharing';
import {
  ComposerDock,
  ComposerSessionProvider,
  useComposerActions,
  useComposerMediaActions,
  useComposerMeta,
  useComposerPresentationActions,
  useComposerSendError,
} from '@/frontend/components/Composer';
import { EmptyIllustration } from '@/frontend/components/EmptyIllustration';
import { useModelPickerData } from '@/frontend/components/ModelPicker';
import {
  createPaintingOutputAttachmentDraft,
  paintingInputIssueLabel,
  PaintingInputProvider,
  type PaintingInputSubmission,
  PaintingWorkspaceInput,
  usePaintingFocusReference,
  usePaintingInputSession,
} from '@/frontend/components/PaintingInput';
import { useBackendModule, useMutation } from '@/frontend/data';
import { usePreference } from '@/frontend/data/hooks';
import { usePaintingBoardUpdate } from '@/frontend/data/paintings/usePaintingBoardUpdate';
import {
  paintingJobParamValues,
  readPaintingJobFailure,
} from '@/frontend/data/paintings/usePaintingJobs';
import { useDeletePaintings } from '@/frontend/data/paintings/usePaintings';
import { useSharePaintingBoards } from '@/frontend/hooks/painting';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { isUniqueModelId, parseUniqueModelId } from '@/shared/data/types/model';
import type { CreationAnnotationSnapshot, Painting } from '@/shared/data/types/painting';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';
import { isSvgMediaType } from '@/shared/utils/imageFileTypes';
import {
  hydrateImageParamDraft,
  type ImageParamDraft,
  imageParamsAspectRatio,
} from '@/shared/utils/imageGenerationParams';
import {
  createPaintingGenerationStrategy,
  PaintingGenerationError,
} from '@/shared/utils/paintingGenerationStrategy';

import { usePaintingAnnotationDraft } from '../hooks/usePaintingAnnotationDraft';
import {
  type PaintingBoardData,
  type PaintingBoardNode,
  usePaintingBoard,
} from '../hooks/usePaintingBoard';
import {
  retryablePaintingInput,
  usePaintingBoardGeneration,
} from '../hooks/usePaintingBoardGeneration';
import {
  paintingNodeChildren,
  paintingNodeId,
  paintingNodeParents,
} from '../utils/paintingBoardGraph';
import { PaintingBoardOverview } from './PaintingBoardOverview';
import { PaintingFocusCanvas } from './PaintingFocusCanvas';
import { PaintingFocusChrome } from './PaintingFocusChrome';
import { PaintingGenerationFailure } from './PaintingGenerationFailure';
import { PaintingGenerationInfoSheet } from './PaintingGenerationInfoSheet';
import { PaintingImageSelection } from './PaintingImageSelection';
import { PaintingLineageStrip } from './PaintingLineageStrip';
import { PaintingOverviewChrome } from './PaintingOverviewChrome';

type Focus = { imageIndex: number; nodeId: string };

/**
 * One page for a whole painting board: the focused image fills the screen
 * (viewing, zooming, annotating and continuing all happen on it), the board
 * overview shows every generation and how they connect, and the composer
 * stays mounted across both so a draft survives moving around the board.
 */
export function PaintingBoardWorkspace({
  boardId,
  initialFocus,
  onClose,
  onReceipt,
}: {
  boardId: string | undefined;
  initialFocus?: { fileEntryId?: string; paintingId: string };
  onClose: () => void;
  onReceipt: (paintingId: string | undefined) => void;
}) {
  return (
    <ComposerSessionProvider retainEditing>
      <Composer.Expansion>
        {/* The board attaches the focused image itself; a sent image never lingers. */}
        <PaintingInputProvider adoptSubmittedReference={false}>
          <PaintingBoardContent
            initialBoardId={boardId}
            initialFocus={initialFocus}
            onClose={onClose}
            onReceipt={onReceipt}
          />
        </PaintingInputProvider>
      </Composer.Expansion>
    </ComposerSessionProvider>
  );
}

function PaintingBoardContent({
  initialBoardId,
  initialFocus,
  onClose,
  onReceipt,
}: {
  initialBoardId: string | undefined;
  initialFocus?: { fileEntryId?: string; paintingId: string };
  onClose: () => void;
  onReceipt: (paintingId: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const { theme: appTheme } = useUniwind();
  const isInPane = usePaneChrome() !== null;
  const { openFeedback } = useFeedbackActions();
  const isScreenFocused = useIsFocused();
  const { alert } = useAlert();
  const { toast } = useToast();
  const insets = useSafeAreaInsets();
  const { backgroundColor: topScrimColor } = useResolveClassNames('bg-constant-black/55');
  const { backgroundColor: bottomScrimColor } = useResolveClassNames('bg-constant-black/65');
  const { backgroundColor: clearScrimColor } = useResolveClassNames('bg-constant-black/0');
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const generation = usePaintingBoardGeneration(initialBoardId);
  const { boardId } = generation;
  const board = usePaintingBoard(boardId);
  const boardSharing = useSharePaintingBoards();
  const imageSharing = useShareFiles();
  const [isSelectingImages, setIsSelectingImages] = useState(false);
  const imageIds = board.paintings.flatMap((painting) => painting.files.output);
  const openImageSelection = useCallback(() => {
    Keyboard.dismiss();
    setIsSelectingImages(true);
  }, []);
  const deletePaintings = useDeletePaintings();
  const paintingsBackend = useBackendModule('paintings');
  const reportError = useComposerSendError({
    getSendErrorLabel: (error) =>
      error instanceof PaintingGenerationError
        ? paintingInputIssueLabel(t, error.issue)
        : undefined,
    sendFailedLabel: t('painting.input.generateFailed'),
  });
  const { getState, restoreAttachments, setAttachments, setDraft } = useComposerActions();
  const { openPhotoLibrary } = useComposerMediaActions();
  const { inputRef } = useComposerMeta();
  const {
    applyParameterDraft,
    localModelId,
    selectLocalModel,
    setExplicitMode,
    setIsSettingsOpen,
  } = usePaintingInputSession();
  const { dismissInput } = useComposerPresentationActions();
  const isEditorPresented = useComposerExpansion()?.state.isPresented ?? false;
  const models = useModelPickerData({ modelType: 'image' });
  const [defaultPaintingModelId] = usePreference('feature.paintings.default_model_id');
  // A board opened as a whole lands on its canvas; a specific image opens on that image.
  const [mode, setMode] = useState<'focus' | 'overview'>(() =>
    initialBoardId && !initialFocus ? 'overview' : 'focus',
  );
  const [isSelectionCleared, setIsSelectionCleared] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
  const [inspectedPaintingId, setInspectedPaintingId] = useState<string | null>(null);
  const [editingRetryTarget, setEditingRetryTarget] = useState<Painting | null>(null);
  const pendingAnnotationSnapshotRef = useRef<CreationAnnotationSnapshot | undefined>(undefined);
  const { cancel: cancelRecipeLoad, run: runRecipeLoad } = useAsyncAction({ mode: 'replace' });
  const [pending, setPending] = useState<{
    paintingId: string;
    paramValues: ImageParamDraft;
  } | null>(null);

  const defaultFocus = defaultBoardFocus(board, initialFocus);
  const activeFocus = focus ?? defaultFocus;
  const focusedNode = activeFocus ? board.nodes.get(activeFocus.nodeId) : undefined;
  const isAwaitingNode =
    !focusedNode && pending !== null && activeFocus?.nodeId === paintingNodeId(pending.paintingId);
  const imageIndex = Math.min(
    activeFocus?.imageIndex ?? 0,
    Math.max(0, (focusedNode?.images.length ?? 1) - 1),
  );
  const focusedImage = focusedNode?.images[imageIndex];
  const previewNode = previewNodeId ? board.nodes.get(previewNodeId) : undefined;
  const shownImage = previewNode?.images[0] ?? focusedImage;
  const focusedPainting = focusedNode?.painting;
  const activeModelId =
    localModelId ??
    (focusedPainting?.modelId && isUniqueModelId(focusedPainting.modelId)
      ? focusedPainting.modelId
      : isUniqueModelId(defaultPaintingModelId)
        ? defaultPaintingModelId
        : null);
  const canUpscaleFocused = Boolean(
    focusedNode?.status.kind === 'ready' &&
    focusedImage &&
    !isSvgMediaType(focusedImage.mediaType) &&
    createPaintingGenerationStrategy(models.getModelItem(activeModelId)?.model).canUpscale,
  );
  const handleUpscaleFocused = useCallback(() => {
    Keyboard.dismiss();
    setExplicitMode('upscale');
    setIsSettingsOpen(true);
  }, [setExplicitMode, setIsSettingsOpen]);
  if (editingRetryTarget && focusedPainting?.id !== editingRetryTarget.id) {
    setEditingRetryTarget(null);
  }
  useFeedbackSource(() => paintingFeedbackContext(mode === 'focus' ? focusedNode : undefined));
  const isGenerating = isAwaitingNode || focusedNode?.status.kind === 'generating';
  // On the canvas the selection is what the composer edits; clearing it starts a new branch.
  const selectedNodeId =
    mode === 'overview' && !isSelectionCleared ? (activeFocus?.nodeId ?? null) : null;

  const referenceImage =
    (mode === 'focus' || selectedNodeId !== null) && focusedNode?.status.kind === 'ready'
      ? (focusedImage ?? null)
      : null;
  usePaintingFocusReference(referenceImage);
  // Notes are drawn on the full-screen image, so only it can send them.
  const annotationKey = mode === 'focus' ? (referenceImage?.fileEntryId ?? null) : null;
  const annotation = usePaintingAnnotationDraft(annotationKey);
  const hasAnnotations = annotation.annotations.length > 0;
  const showBoardChrome = !isEditorPresented;
  const isImmersiveFocus =
    mode === 'focus' &&
    !isSelectingImages &&
    !(boardId && board.loadError && !board.board) &&
    (Boolean(shownImage) || isGenerating || Boolean(focusedNode));
  const workspaceTheme = isImmersiveFocus ? 'dark' : appTheme;

  const focusedPaintingId = focusedNode?.kind === 'painting' ? focusedNode.paintingId : undefined;
  const updateBoard = usePaintingBoardUpdate(boardId, board.board ? focusedPaintingId : undefined);

  const focusNode = useCallback(
    (nodeId: string, nextImageIndex = 0) => {
      cancelRecipeLoad();
      setFocus({ imageIndex: nextImageIndex, nodeId });
      setPreviewNodeId(null);
      setMode('focus');
    },
    [cancelRecipeLoad],
  );
  const selectNode = useCallback(
    (nodeId: string) => {
      cancelRecipeLoad();
      setFocus({ imageIndex: 0, nodeId });
      setIsSelectionCleared(false);
    },
    [cancelRecipeLoad],
  );
  const openCanvas = useCallback(() => {
    setIsSelectionCleared(false);
    setMode('overview');
  }, []);

  const handleGenerate = useCallback(
    async (input: PaintingInputSubmission) => {
      cancelRecipeLoad();
      const activeRetryId = editingRetryTarget?.id;
      const annotationSnapshot = pendingAnnotationSnapshotRef.current;
      pendingAnnotationSnapshotRef.current = undefined;
      const started = await generation.generate(input, {
        ...(annotationSnapshot ? { annotations: annotationSnapshot } : {}),
        ...(activeRetryId ? { paintingId: activeRetryId } : {}),
      });
      setEditingRetryTarget(null);
      if (annotationKey && input.attachments.some((item) => item.fileEntryId === annotationKey)) {
        annotation.clearSubmitted(annotationKey);
      }
      setPending({ paintingId: started.paintingId, paramValues: input.paramValues });
      // The new node appears where the request was made: selected on the canvas, or full screen.
      if (mode === 'overview') selectNode(paintingNodeId(started.paintingId));
      else focusNode(paintingNodeId(started.paintingId));
      onReceipt(started.paintingId);
      return started;
    },
    [
      annotation,
      annotationKey,
      cancelRecipeLoad,
      editingRetryTarget,
      focusNode,
      generation,
      mode,
      onReceipt,
      selectNode,
    ],
  );

  const handlePaintingRemoved = useCallback(
    (paintingId: string) => {
      cancelRecipeLoad();
      const parents = paintingNodeParents(board.graph, paintingNodeId(paintingId));
      const nextPainting =
        board.paintings.find(({ id }) => parents.includes(paintingNodeId(id))) ??
        board.paintings.findLast(({ id }) => id !== paintingId);
      setPending(null);
      setFocus(nextPainting ? { imageIndex: 0, nodeId: paintingNodeId(nextPainting.id) } : null);
      onReceipt(nextPainting?.id);
    },
    [board.graph, board.paintings, cancelRecipeLoad, onReceipt],
  );

  const applyRecipeModelAndParams = useCallback(
    (source: Painting, inputCount: number) => {
      if (!source.modelId || !isUniqueModelId(source.modelId)) return;
      selectLocalModel(source.modelId);
      const strategy = createPaintingGenerationStrategy(models.getModelItem(source.modelId)?.model);
      const explicitSourceMode =
        source.mode === 'upscale' && strategy.canUpscale ? 'upscale' : undefined;
      setExplicitMode(explicitSourceMode);
      const resolvedParameters = strategy.resolveParameters(inputCount, explicitSourceMode);
      const fallbackMode =
        explicitSourceMode === 'upscale'
          ? 'upscale'
          : source.mode === 'edit' || source.mode === 'generate'
            ? source.mode
            : inputCount > 0
              ? 'edit'
              : 'generate';
      const targetMode = resolvedParameters?.mode ?? fallbackMode;
      applyParameterDraft(
        source.modelId,
        targetMode,
        resolvedParameters
          ? hydrateImageParamDraft(source.params, resolvedParameters)
          : source.params,
      );
    },
    [applyParameterDraft, models, selectLocalModel, setExplicitMode],
  );

  const loadRecipeIntoComposer = useCallback(
    async (source: Painting, options: { mode: 'retry' | 'remix' }) => {
      const outcome = await runRecipeLoad(() => paintingsBackend.resolveFiles(source));
      if (outcome.status === 'cancelled' || outcome.status === 'ignored') return;
      if (outcome.status === 'failed') {
        toast.show({ label: t('painting.input.generateFailed'), variant: 'danger' });
        return;
      }
      const inputDrafts = outcome.value.inputs.map((file) =>
        createPaintingOutputAttachmentDraft({
          fileEntryId: file.entry.id,
          uri: file.uri,
        }),
      );
      applyRecipeModelAndParams(source, inputDrafts.length);
      setAttachments(inputDrafts);
      setEditingRetryTarget(options.mode === 'retry' ? source : null);
      setDraft(source.brief ?? source.prompt);
      inputRef.current?.focus();
    },
    [
      applyRecipeModelAndParams,
      inputRef,
      paintingsBackend,
      runRecipeLoad,
      setAttachments,
      setDraft,
      t,
      toast,
    ],
  );

  const handleCancel = useCallback(() => {
    if (!focusedPainting) return;
    cancelRecipeLoad();
    const cancelled = focusedPainting;
    const resolvedPromise = paintingsBackend.resolveFiles(cancelled).catch(() => null);
    void resolvedPromise.then((resolved) =>
      generation
        .cancel(cancelled.id, board.paintings.length === 1)
        .then(() => {
          handlePaintingRemoved(cancelled.id);
          applyRecipeModelAndParams(cancelled, cancelled.files.input.length);
          if (cancelled.annotations && cancelled.files.input[0]) {
            annotation.restoreSnapshot(cancelled.files.input[0], cancelled.annotations);
          } else {
            const restoredPrompt =
              cancelled.annotations?.generalDraft ?? cancelled.brief ?? cancelled.prompt;
            setDraft((current) => (current.trim() ? current : restoredPrompt));
          }
          if (resolved && resolved.inputs.length > 0) {
            const parents = paintingNodeParents(board.graph, paintingNodeId(cancelled.id));
            const nextPainting =
              board.paintings.find(({ id }) => parents.includes(paintingNodeId(id))) ??
              board.paintings.findLast(({ id }) => id !== cancelled.id);
            const returnedImageIds = new Set(nextPainting?.files.output ?? []);
            const extraInputs = resolved.inputs
              .filter((file) => !returnedImageIds.has(file.entry.id))
              .map((file) =>
                createPaintingOutputAttachmentDraft({
                  fileEntryId: file.entry.id,
                  uri: file.uri,
                }),
              );
            if (extraInputs.length > 0) {
              restoreAttachments(extraInputs);
            }
          }
        })
        .catch(reportError),
    );
  }, [
    annotation,
    applyRecipeModelAndParams,
    board.graph,
    board.paintings,
    cancelRecipeLoad,
    focusedPainting,
    generation,
    handlePaintingRemoved,
    paintingsBackend,
    reportError,
    restoreAttachments,
    setDraft,
  ]);

  const confirmDeleteNode = useCallback(() => {
    if (!focusedPainting) return;
    alert.confirm({
      confirmLabel: t('common.delete'),
      description: t('painting.focus.deleteMessage', {
        count: focusedPainting.files.output.length,
      }),
      onConfirm: async () => {
        const isLast = board.paintings.length <= 1;
        try {
          await deletePaintings([focusedPainting.id]);
          if (isLast) onClose();
          else handlePaintingRemoved(focusedPainting.id);
        } catch {
          toast.show({ label: t('painting.focus.deleteFailed'), variant: 'danger' });
        }
      },
      role: 'destructive',
      title: t('painting.focus.deleteTitle'),
    });
  }, [
    alert,
    board.paintings.length,
    deletePaintings,
    focusedPainting,
    handlePaintingRemoved,
    onClose,
    t,
    toast,
  ]);

  const renameBoard = useCallback(() => {
    if (!boardId || !board.board) return;
    alert.prompt({
      confirmLabel: t('common.save'),
      input: {
        accessibilityLabel: t('painting.board.rename'),
        autoFocus: true,
        initialValue: board.board.title,
        maxLength: 80,
      },
      onConfirm: (title) => {
        const trimmed = title.trim();
        if (!trimmed || trimmed === board.board?.title) return;
        void updateBoard({ body: { title: trimmed }, params: { id: boardId } }).catch(() =>
          toast.show({ label: t('painting.board.renameFailed'), variant: 'danger' }),
        );
      },
      title: t('painting.board.rename'),
    });
  }, [alert, board, boardId, t, toast, updateBoard]);

  const { trigger: deleteBoardRequest } = useMutation('DELETE', '/painting-boards/:id', {
    refresh: ['/painting-boards'],
  });
  const confirmDeleteBoard = useCallback(() => {
    if (!boardId) return;
    alert.confirm({
      confirmLabel: t('common.delete'),
      description: t('painting.board.deleteMessage', { count: board.paintings.length }),
      onConfirm: async () => {
        try {
          await deleteBoardRequest({ params: { id: boardId } });
          onClose();
        } catch {
          toast.show({ label: t('painting.board.deleteFailed'), variant: 'danger' });
        }
      },
      role: 'destructive',
      title: t('painting.board.deleteTitle'),
    });
  }, [alert, board.paintings.length, boardId, deleteBoardRequest, onClose, t, toast]);

  const modelName = paintingModelName(focusedPainting?.modelId, models.getModelItem);
  const inspectedPainting = inspectedPaintingId
    ? board.paintings.find((item) => item.id === inspectedPaintingId)
    : undefined;
  const inspectedModelName = paintingModelName(inspectedPainting?.modelId, models.getModelItem);
  const handleCopyPrompt = useCallback(
    async (prompt: string) => {
      if (!prompt.trim()) return;
      try {
        const result = await Clipboard.setStringAsync(prompt);
        if (result === false) {
          toast.show({ label: t('painting.focus.info.copyFailed'), variant: 'danger' });
          return;
        }
        haptics.success();
        toast.show({ label: t('painting.focus.info.promptCopied'), variant: 'success' });
      } catch {
        toast.show({ label: t('painting.focus.info.copyFailed'), variant: 'danger' });
      }
    },
    [t, toast],
  );
  const handleUsePrompt = useCallback(
    (prompt: string) => {
      setInspectedPaintingId(null);
      annotation.selectAnnotation(null);
      const currentDraft = getState().draft;
      const applyPrompt = () => {
        setDraft(prompt);
        inputRef.current?.focus();
      };
      if (!currentDraft.trim() || currentDraft === prompt) {
        applyPrompt();
        return;
      }
      alert.confirm({
        confirmLabel: t('painting.focus.info.replaceDraftConfirm'),
        description: t('painting.focus.info.replaceDraftMessage'),
        onConfirm: applyPrompt,
        title: t('painting.focus.info.replaceDraftTitle'),
      });
    },
    [alert, annotation, getState, inputRef, setDraft, t],
  );
  const lastRatioPrompt = useRef<string | null>(null);
  const prepareRatioChange = useCallback(
    (ratio: string) => {
      // Ratio is a whole-image request; save a selected note before preparing it.
      annotation.selectAnnotation(null);
      const previous = lastRatioPrompt.current;
      const prompt = t('painting.focus.resizePrompt', { ratio });
      setDraft((current) => (!current.trim() || current === previous ? prompt : current));
      lastRatioPrompt.current = prompt;
    },
    [annotation, setDraft, t],
  );

  const retryFocused = useCallback(async () => {
    if (!focusedPainting || focusedNode?.status.kind !== 'stopped') return;
    await generation.retry(focusedPainting, focusedNode.status.job, modelName).catch(reportError);
  }, [focusedNode, focusedPainting, generation, modelName, reportError]);

  const parents = activeFocus
    ? paintingNodeParents(board.graph, activeFocus.nodeId).flatMap(
        (id) => board.nodes.get(id) ?? [],
      )
    : [];
  const childNodes = activeFocus
    ? paintingNodeChildren(board.graph, activeFocus.nodeId).flatMap(
        (id) => board.nodes.get(id) ?? [],
      )
    : [];

  // While typing, the image yields the space above the keyboard and composer.
  const dockHeight = useSharedValue(0);
  const { height: keyboardHeight, progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const keyboardOffset = getComposerKeyboardStickyOffset(insets.bottom);
  // Keep keyboard motion observable by every style, even when the dock height stays fixed.
  const keyboardLift = useDerivedValue(() =>
    Math.max(0, -keyboardHeight.get() - keyboardProgress.get() * keyboardOffset),
  );
  const canvasStyle = useAnimatedStyle(() => ({
    // eslint-disable-next-line cherry-motion/no-layout-animated-style -- Resize the zoom viewport so its pan bounds exclude the lifted dock.
    paddingBottom: keyboardProgress.get() * (dockHeight.get() + 56) + keyboardLift.get(),
    // eslint-disable-next-line cherry-motion/no-layout-animated-style -- Reserve header space in the measured image viewport as keyboard mode opens.
    paddingTop: keyboardProgress.get() * (insets.top + 56),
  }));
  const overlayStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -(dockHeight.get() + 10 + keyboardLift.get()) }],
  }));
  const generationStateStyle = useAnimatedStyle(() => ({
    // eslint-disable-next-line cherry-motion/no-layout-animated-style -- Constrain the scroll viewport so the last generation action remains reachable above the dock.
    paddingBottom: dockHeight.get() + 24 + keyboardLift.get(),
  }));

  const boardTitle = board.board?.title ?? t('painting.board.newBoard');
  const generationParams =
    (focusedNode?.status.kind === 'generating' || focusedNode?.status.kind === 'stopped'
      ? (paintingJobParamValues(focusedNode.status.job) ?? focusedPainting?.params)
      : undefined) ?? (isAwaitingNode ? pending?.paramValues : undefined);
  const loaderRatio = imageParamsAspectRatio(generationParams);
  const loaderWidth = Math.min(
    windowWidth - insets.left - insets.right - 48,
    windowHeight * 0.36 * loaderRatio,
  );

  let canvas;
  if (boardId && board.loadError && !board.board) {
    canvas = (
      <View className="flex-1 justify-center px-8 py-16">
        <ContentState.Error
          description={t('painting.board.unavailableDescription')}
          primaryAction={{ children: t('common.retry'), onPress: board.refetch }}
          prominence="prominent"
          secondaryAction={{ children: t('common.back'), onPress: onClose }}
          title={t('painting.board.unavailable')}
        />
      </View>
    );
  } else if (mode === 'overview' && boardId && board.isLoading) {
    // The canvas positions itself from the first layout it sees, so it waits for the board.
    canvas = <ContentStack size="fill" />;
  } else if (mode === 'overview' && boardId) {
    canvas = (
      <PaintingBoardOverview
        active={isScreenFocused && !isEditorPresented}
        board={board}
        modelName={(node) => paintingModelName(node.painting?.modelId, models.getModelItem)}
        onClearSelection={() => {
          setIsSelectionCleared(true);
          setEditingRetryTarget(null);
        }}
        onCopyPrompt={(prompt) => void handleCopyPrompt(prompt)}
        onInspectPrompt={(node) => {
          if (!node.painting) return;
          Keyboard.dismiss();
          setInspectedPaintingId(node.painting.id);
        }}
        onOpen={focusNode}
        onSelect={selectNode}
        selectedNodeId={selectedNodeId}
      />
    );
  } else if (shownImage && (focusedNode?.status.kind === 'ready' || previewNode)) {
    canvas = (
      <View className="flex-1 bg-constant-black" testID="painting-focus-stage">
        <Animated.View className="flex-1" style={canvasStyle}>
          <PaintingFocusCanvas
            accessibilityLabel={
              focusedPainting?.brief ?? focusedPainting?.prompt ?? t('painting.board.importedImage')
            }
            annotations={previewNode ? [] : annotation.annotations}
            canAnnotate={!previewNode && referenceImage !== null && !annotation.isSubmitting}
            imageCount={focusedNode?.images.length ?? 1}
            key={shownImage.uri}
            mediaType={shownImage.mediaType}
            onAddAnnotation={annotation.addAnnotation}
            onRemoveAnnotation={annotation.removeAnnotation}
            onSelectAnnotation={annotation.selectAnnotation}
            onSwipe={(direction) => {
              if (!focusedNode || !activeFocus) return;
              const count = focusedNode.images.length;
              setFocus({
                imageIndex: (imageIndex + direction + count) % count,
                nodeId: activeFocus.nodeId,
              });
            }}
            selectedAnnotationId={annotation.selectedId}
            uri={shownImage.uri}
          />
        </Animated.View>
        {showBoardChrome ? (
          <>
            <EdgeScrim
              colors={[topScrimColor ?? 'transparent', clearScrimColor ?? 'transparent']}
              pointerEvents="none"
              style={[styles.topEdgeScrim, { height: (isInPane ? 0 : insets.top) + 72 }]}
            />
            <EdgeScrim
              colors={[clearScrimColor ?? 'transparent', bottomScrimColor ?? 'transparent']}
              pointerEvents="none"
              style={[styles.bottomEdgeScrim, { height: Math.max(insets.bottom, 16) + 168 }]}
            />
          </>
        ) : null}
      </View>
    );
  } else if (isGenerating) {
    canvas = (
      <Animated.View
        className="flex-1"
        style={[{ paddingTop: insets.top + 64 }, generationStateStyle]}
      >
        <ScrollView
          contentContainerClassName="grow items-center justify-center px-6 py-4"
          keyboardShouldPersistTaps="handled"
        >
          <Pressable className="items-center" onPress={dismissInput}>
            <ImageGenerationLoader
              accessibilityLabel={t('painting.status.generating')}
              active={isScreenFocused && !isEditorPresented}
              height={loaderWidth / loaderRatio}
              width={loaderWidth}
            />
          </Pressable>
        </ScrollView>
      </Animated.View>
    );
  } else if (focusedNode?.status.kind === 'stopped') {
    const canRetry =
      retryablePaintingInput(focusedPainting, focusedNode.status.job, modelName) !== undefined;
    canvas = (
      <Animated.View
        className="flex-1"
        style={[{ paddingTop: insets.top + 64 }, generationStateStyle]}
      >
        <ScrollView
          contentContainerClassName="grow items-center justify-center px-6 py-4"
          keyboardShouldPersistTaps="handled"
        >
          <PaintingGenerationFailure
            failure={readPaintingJobFailure(focusedNode.status.job)}
            height={loaderWidth / loaderRatio}
            key={focusedNode.id}
            message={focusedNode.status.job?.error?.message}
            onEditRetry={
              focusedPainting
                ? () => void loadRecipeIntoComposer(focusedPainting, { mode: 'retry' })
                : undefined
            }
            onRetry={canRetry ? retryFocused : undefined}
            onReport={(destination) =>
              void openFeedback(paintingFeedbackContext(focusedNode), { destination })
            }
            prompt={focusedPainting?.brief ?? focusedPainting?.prompt}
            status={focusedNode.status.reason}
            width={loaderWidth}
          />
        </ScrollView>
      </Animated.View>
    );
  } else if (focusedNode) {
    canvas = (
      <View className="flex-1 items-center justify-center px-8">
        <Typography.Description align="center">
          {t('painting.focus.imageUnavailable')}
        </Typography.Description>
      </View>
    );
  } else {
    canvas = (
      <Pressable className="flex-1 justify-center px-8" onPress={dismissInput}>
        <ContentState.Empty
          icon={<EmptyIllustration scene="creation" />}
          prominence="prominent"
          title={t('painting.workspace.emptyTitle')}
        />
      </Pressable>
    );
  }

  return (
    <>
      <ScopedTheme theme={workspaceTheme}>
        <View className={isImmersiveFocus ? 'flex-1 bg-constant-black' : 'flex-1'}>
          {isImmersiveFocus ? <StatusBar style="light" /> : null}
          {showBoardChrome && !isSelectingImages && !isImmersiveFocus ? (
            mode === 'overview' ? (
              <PaintingOverviewChrome
                nodeCount={board.graph.nodes.length}
                onBack={onClose}
                onDelete={confirmDeleteBoard}
                onImportPhoto={() => {
                  setIsSelectionCleared(true);
                  setEditingRetryTarget(null);
                  void openPhotoLibrary();
                }}
                onNewImage={() => {
                  setIsSelectionCleared(true);
                  setEditingRetryTarget(null);
                  setExplicitMode(undefined);
                  inputRef.current?.focus();
                }}
                onRename={renameBoard}
                title={boardTitle}
                onSelectImages={imageIds.length > 1 ? openImageSelection : undefined}
                isSharing={boardSharing.isSharing}
                onShare={
                  boardId && board.paintings.some((painting) => painting.files.output.length > 0)
                    ? () => void boardSharing.share([boardId])
                    : undefined
                }
              />
            ) : (
              <PaintingFocusChrome
                boardTitle={boardTitle}
                groupFileEntryIds={focusedNode?.painting?.files.output}
                onSelectImages={imageIds.length > 1 ? openImageSelection : undefined}
                image={focusedNode?.status.kind === 'ready' ? focusedImage : undefined}
                onBack={onClose}
                onDelete={focusedPainting ? confirmDeleteNode : undefined}
                onOpenOverview={boardId ? openCanvas : undefined}
                onShowInfo={
                  focusedPainting ? () => setInspectedPaintingId(focusedPainting.id) : undefined
                }
                onUpscale={canUpscaleFocused ? handleUpscaleFocused : undefined}
              />
            )
          ) : null}
          {/* iOS toolbar composition forces the native header visible while mounted. */}
          <Stack.Screen
            options={{ headerShown: isSelectingImages || (showBoardChrome && !isImmersiveFocus) }}
          />
          {isSelectingImages ? (
            <PaintingImageSelection
              fileIds={imageIds}
              initialId={mode === 'focus' ? focusedImage?.fileEntryId : undefined}
              onClose={() => setIsSelectingImages(false)}
              onShare={(ids) => {
                setIsSelectingImages(false);
                void imageSharing.share(ids);
              }}
            />
          ) : null}
          <View
            accessibilityElementsHidden={isEditorPresented || isSelectingImages}
            className="absolute inset-0"
            importantForAccessibility={
              isEditorPresented || isSelectingImages ? 'no-hide-descendants' : 'auto'
            }
            pointerEvents={isEditorPresented || isSelectingImages ? 'none' : 'auto'}
          >
            {canvas}
          </View>
          {showBoardChrome && !isSelectingImages && isImmersiveFocus ? (
            <PaintingFocusChrome
              boardTitle={boardTitle}
              groupFileEntryIds={focusedNode?.painting?.files.output}
              image={focusedNode?.status.kind === 'ready' ? focusedImage : undefined}
              immersive
              onBack={onClose}
              onDelete={focusedPainting ? confirmDeleteNode : undefined}
              onOpenOverview={boardId ? openCanvas : undefined}
              onSelectImages={imageIds.length > 1 ? openImageSelection : undefined}
              onShowInfo={
                focusedPainting ? () => setInspectedPaintingId(focusedPainting.id) : undefined
              }
              onUpscale={canUpscaleFocused ? handleUpscaleFocused : undefined}
            />
          ) : null}
          {showBoardChrome && !isSelectingImages && mode === 'focus' ? (
            <Animated.View
              className="absolute right-0 bottom-0 left-0 gap-2 px-4"
              pointerEvents="box-none"
              style={overlayStyle}
            >
              {(focusedNode?.images.length ?? 0) > 1 && !hasAnnotations ? (
                <ContentStack align="end" pointerEvents="none">
                  <View className="rounded-full bg-constant-black/55 px-3 py-1">
                    <Text className="text-constant-white text-xs">
                      {imageIndex + 1} / {focusedNode?.images.length}
                    </Text>
                  </View>
                </ContentStack>
              ) : null}
              {hasAnnotations ? (
                <Inline align="stretch" gap="snug" justify="center" wrap>
                  <AnnotationChip
                    label={t('painting.focus.wholeImage')}
                    onPress={() => annotation.selectAnnotation(null)}
                    selected={annotation.selectedId === null}
                  />
                  {annotation.annotations.map((item) => (
                    <AnnotationChip
                      hasText={item.text.trim().length > 0}
                      key={item.id}
                      label={t('painting.editor.annotation', { number: item.id })}
                      onPress={() => annotation.selectAnnotation(item.id)}
                      selected={annotation.selectedId === item.id}
                    />
                  ))}
                </Inline>
              ) : (
                <PaintingLineageStrip
                  childNodes={childNodes}
                  current={focusedNode}
                  onFocus={(nodeId) => focusNode(nodeId)}
                  onPreview={setPreviewNodeId}
                  parents={parents}
                />
              )}
            </Animated.View>
          ) : null}
          <View
            accessibilityElementsHidden={isSelectingImages}
            importantForAccessibility={isSelectingImages ? 'no-hide-descendants' : 'auto'}
            pointerEvents={isSelectingImages ? 'none' : 'box-none'}
            className="absolute inset-0"
            style={{ opacity: isSelectingImages ? 0 : 1 }}
          >
            <ComposerDock
              layoutMode="expandable"
              onHeightChange={(height) => dockHeight.set(height)}
            >
              <PaintingWorkspaceInput
                headerBanner={
                  editingRetryTarget ? (
                    <View className="rounded-full shadow-sm">
                      <Surface shape="pill" testID="painting-retry-banner">
                        <View className="flex-row items-center justify-between gap-2 rounded-full border border-border py-1.5 pr-1.5 pl-3.5">
                          <Inline gap="snug" size="remaining">
                            <PencilIcon className="size-3.5 shrink-0 text-muted-foreground" />
                            <Text
                              className="min-w-0 shrink font-medium text-foreground text-xs"
                              numberOfLines={1}
                            >
                              {t('painting.status.editingFailed')}
                            </Text>
                          </Inline>
                          <Button
                            accessibilityLabel={t('common.close')}
                            icon={<XIcon className="size-4 text-muted-foreground" />}
                            onPress={() => setEditingRetryTarget(null)}
                            shape="pill"
                            size="xs"
                            testID="painting-retry-banner-dismiss"
                            variant="ghost"
                          />
                        </View>
                      </Surface>
                    </View>
                  ) : undefined
                }
                onCancel={handleCancel}
                onGenerate={handleGenerate}
                onRatioChange={prepareRatioChange}
                onSubmissionSettled={() => {
                  pendingAnnotationSnapshotRef.current = undefined;
                }}
                painting={focusedPainting}
                placeholder={
                  mode === 'overview'
                    ? referenceImage
                      ? t('painting.focus.editPlaceholder')
                      : t('painting.board.newRootPlaceholder')
                    : annotation.selectedId !== null
                      ? t('painting.editor.annotationPlaceholder', {
                          number: annotation.selectedId,
                        })
                      : referenceImage
                        ? t('painting.focus.editPlaceholder')
                        : undefined
                }
                preparePrompt={(text, images) => {
                  if (
                    annotationKey &&
                    images.some((image) => image.fileEntryId === annotationKey)
                  ) {
                    pendingAnnotationSnapshotRef.current = annotation.getSnapshot(text);
                    return annotation.preparePrompt(text);
                  }
                  pendingAnnotationSnapshotRef.current = undefined;
                  return text;
                }}
                status={mode === 'focus' && isGenerating && !isAwaitingNode ? 'generating' : 'idle'}
              />
            </ComposerDock>
          </View>
        </View>
      </ScopedTheme>
      {inspectedPainting ? (
        <PaintingGenerationInfoSheet
          modelName={inspectedModelName}
          onDismiss={() => setInspectedPaintingId(null)}
          onRemix={() => {
            const target = inspectedPainting;
            setInspectedPaintingId(null);
            void loadRecipeIntoComposer(target, { mode: 'remix' });
          }}
          onUsePrompt={handleUsePrompt}
          painting={inspectedPainting}
        />
      ) : null}
    </>
  );
}

/** The model's catalog name, or the raw id's model part when it is no longer configured. */
function paintingModelName(
  modelId: string | null | undefined,
  getModelItem: ReturnType<typeof useModelPickerData>['getModelItem'],
): string | undefined {
  if (!modelId) return undefined;
  const name = isUniqueModelId(modelId) ? getModelItem(modelId)?.model.name : undefined;
  return name ?? modelId.split('::').at(-1);
}

/**
 * Until the user moves, the focus follows the opening painting, then the
 * board's remembered node, then its newest generation.
 */
function defaultBoardFocus(
  board: PaintingBoardData,
  initialFocus: { fileEntryId?: string; paintingId: string } | undefined,
): Focus | null {
  for (const paintingId of [initialFocus?.paintingId, board.board?.focusPaintingId]) {
    if (!paintingId) continue;
    const node = board.nodes.get(paintingNodeId(paintingId));
    if (!node) continue;
    const index = node.images.findIndex((image) => image.fileEntryId === initialFocus?.fileEntryId);
    return { imageIndex: Math.max(0, index), nodeId: node.id };
  }
  const latest = board.paintings.at(-1);
  return latest ? { imageIndex: 0, nodeId: paintingNodeId(latest.id) } : null;
}

function AnnotationChip({
  hasText = false,
  label,
  onPress,
  selected,
}: {
  hasText?: boolean;
  label: string;
  onPress: () => void;
  selected: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      className={
        selected
          ? 'h-8 flex-row items-center justify-center gap-1.5 rounded-full bg-foreground px-3.5'
          : 'h-8 flex-row items-center justify-center gap-1.5 rounded-full bg-card/95 px-3.5 active:opacity-70'
      }
      onPress={onPress}
    >
      {hasText ? (
        <View
          className={
            selected ? 'size-1.5 rounded-full bg-background' : 'size-1.5 rounded-full bg-primary'
          }
        />
      ) : null}
      <Text
        className={
          selected
            ? 'font-medium text-background text-sm'
            : 'font-medium text-card-foreground text-sm'
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}

function paintingFeedbackContext(node: PaintingBoardNode | undefined): FeedbackContextInput {
  const job = node && node.status.kind !== 'ready' ? node.status.job : undefined;
  const failure = readPaintingJobFailure(job);
  const modelId = node?.painting?.modelId;
  return {
    feature: 'paintings',
    executionSource: 'local',
    ...(job?.error ? feedbackFailureContext({ ...failure, code: job.error.code }) : {}),
    paintingId: diagnosticIdentifier(node?.painting?.id),
    jobId: diagnosticIdentifier(job?.id),
    occurredAt: job?.status === 'failed' ? feedbackTimestamp(job.finishedAt) : undefined,
    providerId:
      diagnosticIdentifier(node?.painting?.providerId) ??
      diagnosticIdentifier(failure?.context?.providerId),
    modelId:
      diagnosticIdentifier(failure?.context?.modelId) ??
      diagnosticIdentifier(
        modelId && isUniqueModelId(modelId) ? parseUniqueModelId(modelId).modelId : modelId,
      ),
  };
}

const styles = StyleSheet.create({
  bottomEdgeScrim: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  topEdgeScrim: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
});
