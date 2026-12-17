import ImageIcon from '@cherrystudio/app-icons/icons/image';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import type {
  AvatarFrameStyle,
  AvatarMotionPreset,
  AvatarMotionState,
} from '@cherrystudio/avatar-motion/schema';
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
  TextField,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { avatarMetrics, CardContainer, ContentStack, Inline } from '@cherrystudio/ui/layout';
import { loggerService } from '@logger';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import {
  AVATAR_STUDIO_STYLES,
  type AvatarStudioCapabilitySnapshot,
  type AvatarStudioDraft,
  type AvatarStudioStyleId,
} from '@/shared/contracts/avatarStudio';

const logger = loggerService.withContext('AvatarStudioSheet');

const MIRROR_BARE_SCALE = 1.12;
const PREVIEW_STATES = [
  'idle',
  'thinking',
  'searching',
  'running',
  'success',
  'error',
] as const satisfies readonly AvatarMotionState[];

const STYLE_LABEL_KEYS: Record<AvatarStudioStyleId, string> = {
  toy3d: 'avatarStudio.style.toy3d',
  pet: 'avatarStudio.style.pet',
  anime: 'avatarStudio.style.anime',
  flat: 'avatarStudio.style.flat',
  pixel: 'avatarStudio.style.pixel',
};

const STATE_LABEL_KEYS: Record<(typeof PREVIEW_STATES)[number], string> = {
  idle: 'avatarStudio.state.idle',
  thinking: 'avatarStudio.state.thinking',
  searching: 'avatarStudio.state.searching',
  running: 'avatarStudio.state.running',
  success: 'avatarStudio.state.success',
  error: 'avatarStudio.state.error',
};

const PRESET_OPTIONS: readonly { id: AvatarMotionPreset; labelKey: string }[] = [
  { id: 'calm', labelKey: 'avatarStudio.motion.calm' },
  { id: 'lively', labelKey: 'avatarStudio.motion.lively' },
  { id: 'bouncy', labelKey: 'avatarStudio.motion.bouncy' },
];

const FRAME_OPTIONS: readonly { id: AvatarFrameStyle; labelKey: string }[] = [
  { id: 'bare', labelKey: 'avatarStudio.frame.bare' },
  { id: 'circle', labelKey: 'avatarStudio.frame.circle' },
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
 * Dedicated standalone creation flow for AI-generated mobile motion avatars:
 * Step 1: Compose (prompt / persona hint / optional photo reference + style chips)
 * Step 2: L1 live base preview (1 image, ready to apply immediately with breathing + tap bounce)
 * Step 3: Optional L2 2x2 4-expression upgrade (+1 image) & interactive state playground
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

  const [capabilitySnapshot, setCapabilitySnapshot] =
    useState<AvatarStudioCapabilitySnapshot | null>(null);
  const [isLoadingCapability, setIsLoadingCapability] = useState(open);
  const [prevOpen, setPrevOpen] = useState(open);

  const [step, setStep] = useState<StudioStep>('compose');
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState<AvatarStudioStyleId>('toy3d');
  const [referenceImageUri, setReferenceImageUri] = useState<string | null>(null);

  const [draft, setDraft] = useState<AvatarStudioDraft | null>(null);
  const [motionPreset, setMotionPreset] = useState<AvatarMotionPreset>('lively');
  const [frameStyle, setFrameStyle] = useState<AvatarFrameStyle>('bare');
  const [previewState, setPreviewState] = useState<AvatarMotionState>('idle');
  const [reactionTrigger, setReactionTrigger] = useState(0);
  const [isApplying, setIsApplying] = useState(false);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setIsLoadingCapability(true);
    } else {
      setStep('compose');
      setDraft(null);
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
    if (nextDraft.qaPreviewUri) {
      tempUrisRef.current.add(nextDraft.qaPreviewUri);
    }
  }, []);

  const cleanupUnusedDrafts = useCallback(() => {
    const applied = appliedUrisRef.current;
    const toDelete = [...tempUrisRef.current].filter((uri) => !applied.has(uri));
    tempUrisRef.current.clear();
    if (toDelete.length > 0) {
      void avatarStudio.discardDrafts(toDelete);
    }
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
      .then((snapshot) => {
        if (mounted) {
          setCapabilitySnapshot(snapshot);
        }
      })
      .catch((error) => {
        logger.warn('Failed to resolve avatar studio capability', { error });
      })
      .finally(() => {
        if (mounted) {
          setIsLoadingCapability(false);
        }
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
      if (uri) {
        setReferenceImageUri(uri);
      }
    } catch (error) {
      logger.warn('Reference image pick failed', { error });
    }
  }, []);

  const handleUsePersonaPrompt = useCallback(() => {
    const trimmedName = agentName.trim();
    const snippet = agentInstructions?.trim().slice(0, 120);
    const suggestion = snippet ? `${trimmedName ? `${trimmedName}: ` : ''}${snippet}` : trimmedName;
    if (suggestion) {
      setPrompt(suggestion);
    }
  }, [agentInstructions, agentName]);

  const handleGenerateBase = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStep('generating-base');

    try {
      const created = await avatarStudio.generateBase(
        {
          prompt,
          style,
          agentName: agentName.trim() || undefined,
          agentInstructions: agentInstructions?.trim() || undefined,
          referenceImageUri: referenceImageUri ?? undefined,
          motionPreset,
          frameStyle,
        },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      trackDraftUris(created);
      setDraft(created);
      setFrameStyle(created.manifest.frameStyle);
      setMotionPreset(created.manifest.motionPreset);
      setPreviewState('idle');
      setStep('preview');
      haptics.success();
    } catch (error) {
      if (controller.signal.aborted) return;
      logger.error('Failed to generate base motion avatar', error as Error);
      toast.show({ label: t('avatarStudio.error.generateFailed'), variant: 'danger' });
      setStep(draft ? 'preview' : 'compose');
    }
  }, [
    agentInstructions,
    agentName,
    avatarStudio,
    draft,
    frameStyle,
    motionPreset,
    prompt,
    referenceImageUri,
    style,
    t,
    toast,
    trackDraftUris,
  ]);

  const handleUpgradeExpressions = useCallback(async () => {
    if (!draft) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStep('upgrading-sheet');

    try {
      const upgraded = await avatarStudio.upgradeStateSheet(
        {
          baseImageUri: draft.baseImageUri,
          motionPreset,
          frameStyle,
        },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      trackDraftUris(upgraded);
      setDraft(upgraded);
      setFrameStyle(upgraded.manifest.frameStyle);
      setPreviewState('success');
      setReactionTrigger((count) => count + 1);
      setStep('preview');
      haptics.success();
    } catch (error) {
      if (controller.signal.aborted) return;
      logger.error('Failed to upgrade avatar expression sheet', error as Error);
      toast.show({ label: t('avatarStudio.error.upgradeFailed'), variant: 'danger' });
      // Keep the working L1 draft intact so the user never loses their base character.
      setStep('preview');
    }
  }, [avatarStudio, draft, frameStyle, motionPreset, t, toast, trackDraftUris]);

  const handleApply = useCallback(async () => {
    if (!draft || isApplying) return;
    setIsApplying(true);
    try {
      let finalCavatarUri = draft.cavatarUri;
      let finalFrameStyle = draft.manifest.frameStyle;

      if (
        motionPreset !== draft.manifest.motionPreset ||
        frameStyle !== draft.manifest.frameStyle
      ) {
        const repacked = await avatarStudio.updateDraftPresentation({
          cavatarUri: draft.cavatarUri,
          motionPreset,
          frameStyle,
        });
        tempUrisRef.current.add(repacked.cavatarUri);
        finalCavatarUri = repacked.cavatarUri;
        finalFrameStyle = repacked.manifest.frameStyle;
      }

      appliedUrisRef.current = new Set([finalCavatarUri, draft.posterUri]);
      await onApply({
        cavatarUri: finalCavatarUri,
        posterUri: draft.posterUri,
        frameStyle: finalFrameStyle,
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
  }, [avatarStudio, draft, frameStyle, isApplying, motionPreset, onApply, onClose, t, toast]);

  const handleOpenModelSettings = useCallback(() => {
    onClose();
    router.push('/settings/model');
  }, [onClose, router]);

  const handleCancelWork = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStep(draft ? 'preview' : 'compose');
  }, [draft]);

  const capability = capabilitySnapshot?.capability;
  const isAvailable = capability && capability.tier !== 'unavailable';
  const canUpgradeSheet = Boolean(
    capability?.tier === 'state-sheet' && draft?.manifest.kind === 'single',
  );
  const mirrorUnit = Math.min(avatarMetrics.mirror.width, avatarMetrics.mirror.height);
  const effectiveFrameStyle: AvatarFrameStyle =
    draft && !draft.manifest.hasTransparency ? 'circle' : frameStyle;

  const footer =
    !isAvailable || isLoadingCapability ? undefined : step === 'compose' ? (
      <Button
        icon={<SparklesIcon />}
        onPress={() => void handleGenerateBase()}
        size="lg"
        testID="avatar-studio-generate-button"
        variant="default"
      >
        <Button.Label>{t('avatarStudio.actions.generate')}</Button.Label>
      </Button>
    ) : step === 'generating-base' || step === 'upgrading-sheet' ? (
      <Button onPress={handleCancelWork} size="lg" variant="secondary">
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
              onPress={() => setStep('compose')}
              size="lg"
              variant="secondary"
            >
              <Button.Label>{t('avatarStudio.actions.regenerate')}</Button.Label>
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
              onPress: handleOpenModelSettings,
            }}
            title={t('avatarStudio.unavailable.title')}
          />
        ) : step === 'generating-base' ? (
          <ContentState.Loading
            description={t('avatarStudio.loading.baseDescription')}
            title={t('avatarStudio.loading.baseTitle')}
          />
        ) : step === 'upgrading-sheet' ? (
          <ContentState.Loading
            description={t('avatarStudio.loading.upgradeDescription')}
            title={t('avatarStudio.loading.upgradeTitle')}
          />
        ) : step === 'preview' && draft ? (
          <ContentStack gap="panel">
            <CardContainer bordered>
              <ContentStack align="center" gap="item">
                <AvatarNamePill.Stack
                  avatar={
                    <AvatarMirror
                      accessibilityLabel={t('avatarStudio.preview.tapHint')}
                      active={
                        previewState === 'thinking' ||
                        previewState === 'searching' ||
                        previewState === 'running'
                      }
                      contentKind={effectiveFrameStyle === 'circle' ? 'image' : 'vector'}
                      height={avatarMetrics.mirror.height}
                      onPress={() => setReactionTrigger((count) => count + 1)}
                      testID="avatar-studio-preview-mirror"
                      width={avatarMetrics.mirror.width}
                    >
                      <MotionAvatar
                        animated
                        motionPresetOverride={motionPreset}
                        posterUri={draft.posterUri}
                        reactionTrigger={reactionTrigger}
                        size={
                          effectiveFrameStyle === 'bare'
                            ? Math.round(mirrorUnit * MIRROR_BARE_SCALE)
                            : mirrorUnit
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
                    onPress={() => setReactionTrigger((count) => count + 1)}
                  />
                </AvatarNamePill.Stack>
                <Typography.Caption align="center">
                  {t('avatarStudio.preview.tapHint')}
                </Typography.Caption>
                {draft.warnings.includes('opaque_background') ? (
                  <Typography.Caption align="center" tone="warning">
                    {t('avatarStudio.warning.opaqueBackground')}
                  </Typography.Caption>
                ) : null}
              </ContentStack>
            </CardContainer>

            <ContentStack gap="compact">
              <Typography.Caption>{t('avatarStudio.preview.statesLabel')}</Typography.Caption>
              <Inline gap="compact" wrap>
                {PREVIEW_STATES.map((state) => (
                  <Chip
                    key={state}
                    onSelectedChange={() => setPreviewState(state)}
                    selected={previewState === state}
                  >
                    {t(STATE_LABEL_KEYS[state])}
                  </Chip>
                ))}
              </Inline>
            </ContentStack>

            <ContentStack gap="compact">
              <Typography.Caption>{t('avatarStudio.preview.motionLabel')}</Typography.Caption>
              <Inline gap="compact" wrap>
                {PRESET_OPTIONS.map((option) => (
                  <Chip
                    key={option.id}
                    onSelectedChange={() => setMotionPreset(option.id)}
                    selected={motionPreset === option.id}
                  >
                    {t(option.labelKey)}
                  </Chip>
                ))}
              </Inline>
            </ContentStack>

            <ContentStack gap="compact">
              <Typography.Caption>{t('avatarStudio.preview.frameLabel')}</Typography.Caption>
              <Inline gap="compact" wrap>
                {FRAME_OPTIONS.map((option) => (
                  <Chip
                    disabled={option.id === 'bare' && !draft.manifest.hasTransparency}
                    key={option.id}
                    onSelectedChange={() => setFrameStyle(option.id)}
                    selected={effectiveFrameStyle === option.id}
                  >
                    {t(option.labelKey)}
                  </Chip>
                ))}
              </Inline>
            </ContentStack>
          </ContentStack>
        ) : (
          <ContentStack gap="panel">
            <TextField label={t('avatarStudio.compose.promptLabel')}>
              <Input
                accessibilityLabel={t('avatarStudio.compose.promptLabel')}
                multiline
                multilineMode="autoGrow"
                onChangeText={setPrompt}
                placeholder={t('avatarStudio.compose.promptPlaceholder')}
                testID="avatar-studio-prompt-input"
                value={prompt}
              />
              <TextField.Description>
                {t('avatarStudio.compose.modelBadge', {
                  model: capabilitySnapshot?.modelName ?? '',
                })}
              </TextField.Description>
            </TextField>

            <Inline gap="compact" wrap>
              {agentName.trim() || agentInstructions?.trim() ? (
                <Button onPress={handleUsePersonaPrompt} size="sm" variant="secondary">
                  <Button.Label>{t('avatarStudio.compose.usePersona')}</Button.Label>
                </Button>
              ) : null}
              {capability.supportsStateSheet ? (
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
            </Inline>

            <ContentStack gap="compact">
              <Typography.Caption>{t('avatarStudio.compose.styleLabel')}</Typography.Caption>
              <Inline gap="compact" wrap>
                {AVATAR_STUDIO_STYLES.map((styleId) => (
                  <Chip
                    key={styleId}
                    onSelectedChange={() => setStyle(styleId)}
                    selected={style === styleId}
                  >
                    {t(STYLE_LABEL_KEYS[styleId])}
                  </Chip>
                ))}
              </Inline>
            </ContentStack>
          </ContentStack>
        )}
      </SheetContent>
    </BottomSheet>
  );
}
