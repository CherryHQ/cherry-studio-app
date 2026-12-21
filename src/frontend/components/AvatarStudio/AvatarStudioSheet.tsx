import ImageIcon from '@cherrystudio/app-icons/icons/image';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import type { AvatarFrameStyle, AvatarMotionState } from '@cherrystudio/avatar-motion/schema';
import {
  AvatarMirror,
  AvatarNamePill,
  BottomSheet,
  Button,
  Chip,
  ContentState,
  Input,
  MotionAvatar,
  SheetContent,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { avatarMetrics, ContentStack, Inline } from '@cherrystudio/ui/layout';
import { loggerService } from '@logger';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import type {
  AvatarStudioCapabilitySnapshot,
  AvatarStudioDraft,
  AvatarStudioStyleId,
} from '@/shared/contracts/avatarStudio';
import type { UniqueModelId } from '@/shared/data/types/model';

const logger = loggerService.withContext('AvatarStudioSheet');
const MIRROR_BARE_SCALE = 1.12;
const MAX_SESSION_DRAFTS = 4;

const STYLE_OPTIONS: readonly { id: AvatarStudioStyleId; labelKey: string }[] = [
  { id: 'toy3d', labelKey: 'avatarStudio.style.toy3d' },
  { id: 'pet', labelKey: 'avatarStudio.style.pet' },
  { id: 'anime', labelKey: 'avatarStudio.style.anime' },
  { id: 'flat', labelKey: 'avatarStudio.style.flat' },
  { id: 'pixel', labelKey: 'avatarStudio.style.pixel' },
];

const STATE_OPTIONS: readonly { id: AvatarMotionState; labelKey: string }[] = [
  { id: 'idle', labelKey: 'avatarStudio.state.idle' },
  { id: 'thinking', labelKey: 'avatarStudio.state.thinking' },
  { id: 'running', labelKey: 'avatarStudio.state.running' },
  { id: 'success', labelKey: 'avatarStudio.state.success' },
];

export type AvatarStudioSelection = {
  cavatarUri: string;
  posterUri: string;
  frameStyle: AvatarFrameStyle;
};

export type AvatarStudioSheetProps = {
  agentName: string;
  agentInstructions?: string;
  open: boolean;
  onClose: () => void;
  onApply: (selection: AvatarStudioSelection) => Promise<void> | void;
};

type StudioStep = 'compose' | 'generating-base' | 'preview' | 'upgrading-sheet';

/**
 * Streamlined standalone creation flow for AI-generated mobile motion avatars:
 * Compose (1-tap or prompt + style) -> Live preview (4 states, draft compare, inline refine, optional L2) -> Apply.
 */
export function AvatarStudioSheet({
  agentName,
  agentInstructions,
  open,
  onClose,
  onApply,
}: AvatarStudioSheetProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const avatarStudio = useBackendModule('avatarStudio');

  const [snapshot, setSnapshot] = useState<AvatarStudioCapabilitySnapshot | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<UniqueModelId | null>(null);
  const [isLoadingCapability, setIsLoadingCapability] = useState(open);
  const [prevOpen, setPrevOpen] = useState(open);

  const [step, setStep] = useState<StudioStep>('compose');
  const [prompt, setPrompt] = useState('');
  const [refinePrompt, setRefinePrompt] = useState('');
  const [style, setStyle] = useState<AvatarStudioStyleId>('toy3d');
  const [referenceImageUri, setReferenceImageUri] = useState<string | null>(null);

  const [draftState, setDraftState] = useState<{
    items: AvatarStudioDraft[];
    activeIndex: number;
  }>({ items: [], activeIndex: 0 });
  const [previewState, setPreviewState] = useState<AvatarMotionState>('idle');
  const [reactionTrigger, setReactionTrigger] = useState(0);
  const [isApplying, setIsApplying] = useState(false);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setIsLoadingCapability(true);
    } else {
      setStep('compose');
      setRefinePrompt('');
      setDraftState({ items: [], activeIndex: 0 });
      setReferenceImageUri(null);
      setPreviewState('idle');
      setIsApplying(false);
    }
  }

  const abortRef = useRef<AbortController | null>(null);
  const tempUrisRef = useRef<Set<string>>(new Set());
  const appliedUrisRef = useRef<Set<string>>(new Set());

  const trackDraftUris = useCallback((nextDraft: AvatarStudioDraft) => {
    tempUrisRef.current.add(nextDraft.cavatarUri);
    tempUrisRef.current.add(nextDraft.posterUri);
    tempUrisRef.current.add(nextDraft.baseImageUri);
  }, []);

  const cleanupUnusedDrafts = useCallback(() => {
    const toDelete = [...tempUrisRef.current].filter((uri) => !appliedUrisRef.current.has(uri));
    tempUrisRef.current.clear();
    if (toDelete.length > 0) void avatarStudio.discardDrafts(toDelete);
  }, [avatarStudio]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      cleanupUnusedDrafts();
      appliedUrisRef.current.clear();
      return;
    }

    let mounted = true;
    void avatarStudio
      .getCapability()
      .then((next) => {
        if (!mounted) return;
        setSnapshot(next);
        setSelectedModelId((current) =>
          current && next.models.some((model) => model.uniqueModelId === current)
            ? current
            : next.defaultModelId,
        );
      })
      .catch((error) => {
        logger.warn('Failed to resolve avatar studio capability', { error });
      })
      .finally(() => {
        if (mounted) setIsLoadingCapability(false);
      });

    return () => {
      mounted = false;
    };
  }, [avatarStudio, cleanupUnusedDrafts, open]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      cleanupUnusedDrafts();
    },
    [cleanupUnusedDrafts],
  );

  const availableModels = snapshot?.models ?? [];
  const activeModel =
    availableModels.find((model) => model.uniqueModelId === selectedModelId) ??
    availableModels[0] ??
    null;
  const activeModelId = activeModel?.uniqueModelId;
  const drafts = draftState.items;
  const activeDraftIndex = draftState.activeIndex;
  const draft = drafts[activeDraftIndex] ?? null;

  const handlePickReference = useCallback(async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        allowsEditing: true,
        aspect: [1, 1],
        mediaTypes: ['images'],
        quality: 0.9,
        selectionLimit: 1,
      });
      const uri = result.canceled ? undefined : result.assets[0]?.uri;
      if (uri) setReferenceImageUri(uri);
    } catch (error) {
      logger.warn('Reference image pick failed', { error });
    }
  }, []);

  const runGenerateBase = useCallback(
    async (options?: { refineText?: string; refineFromUri?: string }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStep('generating-base');

      const trimmedRefine = options?.refineText?.trim();
      const isRefine = Boolean(trimmedRefine && options?.refineFromUri);

      try {
        const created = await avatarStudio.generateBase(
          {
            prompt: isRefine ? trimmedRefine! : prompt,
            style,
            uniqueModelId: activeModelId,
            agentName: agentName.trim() || undefined,
            agentInstructions: agentInstructions?.trim() || undefined,
            referenceImageUri: isRefine ? undefined : (referenceImageUri ?? undefined),
            refineFromUri: isRefine ? options?.refineFromUri : undefined,
          },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        trackDraftUris(created);
        setDraftState((prev) => {
          const items = [...prev.items, created].slice(-MAX_SESSION_DRAFTS);
          return { items, activeIndex: items.length - 1 };
        });
        setRefinePrompt('');
        setPreviewState('idle');
        setStep('preview');
        haptics.success();
      } catch (error) {
        if (controller.signal.aborted) return;
        logger.error('Failed to generate base motion avatar', error as Error);
        toast.show({ label: t('avatarStudio.error.generateFailed'), variant: 'danger' });
        setStep(drafts.length > 0 ? 'preview' : 'compose');
      }
    },
    [
      activeModelId,
      agentInstructions,
      agentName,
      avatarStudio,
      drafts.length,
      prompt,
      referenceImageUri,
      style,
      t,
      toast,
      trackDraftUris,
    ],
  );

  const handleUpgradeExpressions = useCallback(async () => {
    if (!draft) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStep('upgrading-sheet');

    try {
      const upgraded = await avatarStudio.upgradeStateSheet(
        { baseImageUri: draft.baseImageUri, uniqueModelId: activeModelId },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      trackDraftUris(upgraded);
      setDraftState((prev) => ({
        ...prev,
        items: prev.items.map((item, idx) => (idx === prev.activeIndex ? upgraded : item)),
      }));
      setPreviewState('success');
      setReactionTrigger((count) => count + 1);
      setStep('preview');
      haptics.success();
    } catch (error) {
      if (controller.signal.aborted) return;
      logger.error('Failed to upgrade avatar expression sheet', error as Error);
      toast.show({ label: t('avatarStudio.error.upgradeFailed'), variant: 'danger' });
      setStep('preview');
    }
  }, [activeModelId, avatarStudio, draft, t, toast, trackDraftUris]);

  const handleApply = useCallback(async () => {
    if (!draft || isApplying) return;
    setIsApplying(true);
    try {
      appliedUrisRef.current = new Set([draft.cavatarUri, draft.posterUri]);
      await onApply({
        cavatarUri: draft.cavatarUri,
        posterUri: draft.posterUri,
        frameStyle: draft.manifest.frameStyle,
      });
      haptics.success();
      onClose();
    } catch (error) {
      appliedUrisRef.current.clear();
      logger.error('Failed to apply generated motion avatar', error as Error);
      toast.show({ label: t('agent.toast.avatarSaveFailed'), variant: 'danger' });
    } finally {
      setIsApplying(false);
    }
  }, [draft, isApplying, onApply, onClose, t, toast]);

  const isAvailable = activeModel !== null;
  const canRefine = Boolean(activeModel?.capability.supportsStateSheet);
  const canUpgradeSheet = Boolean(
    activeModel?.capability.tier === 'state-sheet' && draft?.manifest.kind === 'single',
  );
  const previewUnit = avatarMetrics.preview;
  const effectiveFrameStyle: AvatarFrameStyle = draft?.manifest.frameStyle ?? 'bare';
  const hasRefineText = Boolean(refinePrompt.trim());
  const triggerReaction = useCallback(() => setReactionTrigger((count) => count + 1), []);

  const footer =
    !isAvailable || isLoadingCapability ? undefined : step === 'compose' ? (
      <Button
        icon={<SparklesIcon />}
        onPress={() => void runGenerateBase()}
        size="lg"
        testID="avatar-studio-generate-button"
        variant="default"
      >
        <Button.Label>{t('avatarStudio.actions.generate')}</Button.Label>
      </Button>
    ) : step === 'generating-base' || step === 'upgrading-sheet' ? (
      <Button
        onPress={() => {
          abortRef.current?.abort();
          abortRef.current = null;
          setStep(drafts.length > 0 ? 'preview' : 'compose');
        }}
        size="lg"
        variant="secondary"
      >
        <Button.Label>{t('common.cancel')}</Button.Label>
      </Button>
    ) : (
      <ContentStack gap="compact">
        {canUpgradeSheet ? (
          <Button
            disabled={isApplying}
            icon={<SparklesIcon />}
            onPress={() => void handleUpgradeExpressions()}
            size="sm"
            testID="avatar-studio-upgrade-button"
            variant="secondary"
          >
            <Button.Label>{t('avatarStudio.actions.upgradeExpressions')}</Button.Label>
          </Button>
        ) : null}
        <Inline gap="item">
          <ContentStack size="fill">
            <Button
              disabled={isApplying}
              icon={<RefreshCwIcon />}
              onPress={() =>
                void runGenerateBase(
                  hasRefineText && draft
                    ? { refineText: refinePrompt, refineFromUri: draft.baseImageUri }
                    : undefined,
                )
              }
              size="lg"
              variant="secondary"
            >
              <Button.Label>
                {t(
                  hasRefineText && canRefine
                    ? 'avatarStudio.actions.refine'
                    : 'avatarStudio.actions.regenerate',
                )}
              </Button.Label>
            </Button>
          </ContentStack>
          <ContentStack size="fill">
            <Button
              disabled={isApplying}
              onPress={() => void handleApply()}
              size="lg"
              testID="avatar-studio-apply-button"
              variant="default"
            >
              <Button.Label>{t('avatarStudio.actions.apply')}</Button.Label>
            </Button>
          </ContentStack>
        </Inline>
      </ContentStack>
    );

  return (
    <BottomSheet
      avoidKeyboard
      footer={footer}
      onClose={onClose}
      open={open}
      size="large"
      testID="avatar-studio-sheet"
      title={t('avatarStudio.title')}
    >
      <SheetContent layout="sections">
        {isLoadingCapability ? (
          <ContentState.Loading title={t('avatarStudio.loading.checkingModel')} />
        ) : !isAvailable ? (
          <ContentState.Empty
            description={t('avatarStudio.unavailable.description')}
            primaryAction={{
              children: t('avatarStudio.unavailable.openSettings'),
              onPress: () => {
                onClose();
                router.push('/settings/model');
              },
            }}
            title={t('avatarStudio.unavailable.title')}
          />
        ) : step === 'generating-base' || step === 'upgrading-sheet' ? (
          <ContentState.Loading
            title={t(
              step === 'generating-base'
                ? 'avatarStudio.loading.baseTitle'
                : 'avatarStudio.loading.upgradeTitle',
            )}
          />
        ) : step === 'preview' && draft ? (
          <ContentStack gap="panel">
            <ContentStack align="center" gap="item">
              <AvatarNamePill.Stack
                avatar={
                  <AvatarMirror
                    accessibilityLabel={agentName || t('avatarStudio.preview.defaultName')}
                    active={previewState === 'thinking' || previewState === 'running'}
                    contentKind={effectiveFrameStyle === 'circle' ? 'image' : 'vector'}
                    height={previewUnit}
                    onPress={triggerReaction}
                    testID="avatar-studio-preview-mirror"
                    width={previewUnit}
                  >
                    <MotionAvatar
                      animated
                      posterUri={draft.posterUri}
                      reactionTrigger={reactionTrigger}
                      size={
                        effectiveFrameStyle === 'bare'
                          ? Math.round(previewUnit * MIRROR_BARE_SCALE)
                          : previewUnit
                      }
                      state={previewState}
                      uri={draft.cavatarUri}
                    />
                  </AvatarMirror>
                }
              >
                <AvatarNamePill
                  accessibilityLabel={agentName || t('avatarStudio.preview.defaultName')}
                  name={agentName || t('avatarStudio.preview.defaultName')}
                  onPress={triggerReaction}
                />
              </AvatarNamePill.Stack>
              {draft.warnings.includes('opaque_background') ? (
                <Typography.Caption align="center" tone="warning">
                  {t('avatarStudio.warning.opaqueBackground')}
                </Typography.Caption>
              ) : null}
              {drafts.length > 1 ? (
                <Inline gap="compact" justify="center" wrap>
                  {drafts.map((item, index) => (
                    <Chip.Selectable
                      key={item.draftId}
                      onSelectedChange={() =>
                        setDraftState((prev) => ({ ...prev, activeIndex: index }))
                      }
                      selected={index === activeDraftIndex}
                    >
                      {`#${index + 1}`}
                    </Chip.Selectable>
                  ))}
                </Inline>
              ) : null}
            </ContentStack>

            <Inline gap="compact" justify="center" wrap>
              {STATE_OPTIONS.map((option) => (
                <Chip.Selectable
                  key={option.id}
                  onSelectedChange={() => setPreviewState(option.id)}
                  selected={previewState === option.id}
                >
                  {t(option.labelKey)}
                </Chip.Selectable>
              ))}
            </Inline>

            {canRefine ? (
              <Input
                accessibilityLabel={t('avatarStudio.preview.refinePlaceholder')}
                onChangeText={setRefinePrompt}
                placeholder={t('avatarStudio.preview.refinePlaceholder')}
                testID="avatar-studio-refine-input"
                value={refinePrompt}
              />
            ) : null}
          </ContentStack>
        ) : (
          <ContentStack gap="panel">
            <Input
              accessibilityLabel={t('avatarStudio.compose.promptPlaceholder')}
              multiline
              multilineMode="autoGrow"
              onChangeText={setPrompt}
              placeholder={t('avatarStudio.compose.promptPlaceholder')}
              testID="avatar-studio-prompt-input"
              value={prompt}
            />

            <Inline gap="compact" wrap>
              {STYLE_OPTIONS.map((option) => (
                <Chip.Selectable
                  key={option.id}
                  onSelectedChange={() => setStyle(option.id)}
                  selected={style === option.id}
                >
                  {t(option.labelKey)}
                </Chip.Selectable>
              ))}
            </Inline>

            {canRefine || availableModels.length > 1 ? (
              <Inline gap="compact" wrap>
                {canRefine ? (
                  <Button
                    icon={<ImageIcon />}
                    onPress={() => void handlePickReference()}
                    size="sm"
                    variant="secondary"
                  >
                    <Button.Label>
                      {referenceImageUri
                        ? t('avatarStudio.compose.referencePicked')
                        : t('avatarStudio.compose.pickReference')}
                    </Button.Label>
                  </Button>
                ) : null}
                {availableModels.length > 1
                  ? availableModels.map((model) => (
                      <Chip.Selectable
                        key={model.uniqueModelId}
                        onSelectedChange={() => setSelectedModelId(model.uniqueModelId)}
                        selected={model.uniqueModelId === activeModel.uniqueModelId}
                      >
                        {model.name}
                      </Chip.Selectable>
                    ))
                  : null}
              </Inline>
            ) : null}
          </ContentStack>
        )}
      </SheetContent>
    </BottomSheet>
  );
}
