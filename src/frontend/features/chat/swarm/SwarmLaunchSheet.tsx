import {
  BottomSheet,
  Button,
  NoticeLine,
  SheetContent,
  Swarm,
  type SwarmLaunchWorkerPreview,
} from '@cherrystudio/ui/components';
import { ActionRow, ContentStack } from '@cherrystudio/ui/layout';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AgentAvatar } from '@/frontend/components/Avatar';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import {
  buildSwarmCoordinatorPrompt,
  buildSwarmLaunchDraft,
  SWARM_TEMPLATES,
  type SwarmTemplateId,
} from '@/shared/swarm';

import { resolveSwarmAvatarConfig, resolveSwarmAvatarRenderMode } from './swarmAvatarPreset';
import {
  getSwarmContextModeLabel,
  getSwarmRoleKeyLabel,
  getSwarmTemplateCopy,
} from './swarmLabels';

const DEFAULT_TEMPLATE_ID: SwarmTemplateId = 'deep-research-synthesis';

export type SwarmLaunchSheetProps = {
  readonly initialGoal: string;
  readonly onClose: () => void;
  readonly onLaunch: (prompt: string) => Promise<void>;
  readonly open: boolean;
  readonly openNonce: number;
};

/**
 * Pre-launch orchestration confirmation sheet triggered via `/swarm` or the composer tools menu.
 * Lets the user pick a preset template, refine the goal, inspect the planned workers, and launch.
 */
export function SwarmLaunchSheet({
  initialGoal,
  onClose,
  onLaunch,
  open,
  openNonce,
}: SwarmLaunchSheetProps) {
  const { t } = useTranslation();
  const [templateId, setTemplateId] = useState<SwarmTemplateId>(DEFAULT_TEMPLATE_ID);
  const [goal, setGoal] = useState(initialGoal);
  const [launchError, setLaunchError] = useState<string>();
  const [syncedNonce, setSyncedNonce] = useState(openNonce);

  if (openNonce !== syncedNonce) {
    setSyncedNonce(openNonce);
    setGoal(initialGoal);
    setLaunchError(undefined);
  }

  const launchAction = useAsyncAction();

  const draft = useMemo(() => buildSwarmLaunchDraft(templateId, goal), [goal, templateId]);

  const templateOptions = useMemo(
    () =>
      SWARM_TEMPLATES.map((template) => {
        const copy = getSwarmTemplateCopy(template.id, t);
        return {
          id: template.id,
          title: copy.title,
          description: copy.description,
          badge: copy.badge,
          selected: template.id === templateId,
          onSelect: () => setTemplateId(template.id),
          testID: `swarm-template-${template.id}`,
        };
      }),
    [t, templateId],
  );

  const workerPreviews = useMemo<readonly SwarmLaunchWorkerPreview[]>(
    () =>
      draft.workers.map((worker) => {
        const avatarConfig = resolveSwarmAvatarConfig(worker.name, {});
        const renderMode = resolveSwarmAvatarRenderMode({ placement: 'launch' });
        return {
          name: worker.name,
          roleLabel: getSwarmRoleKeyLabel(worker.roleLabelKey, t),
          contextLabel: getSwarmContextModeLabel(worker.contextMode, t),
          sliceTarget: worker.sliceTarget,
          renderAvatar: (size: number) => (
            <AgentAvatar
              animated={renderMode.animated}
              avatar={avatarConfig.avatar}
              cherryState={renderMode.cherryState}
              name={avatarConfig.name}
              size={size}
            />
          ),
        };
      }),
    [draft.workers, t],
  );

  const canConfirm = Boolean(goal.trim()) && !launchAction.isRunning;

  const handleConfirm = useCallback(async () => {
    if (!goal.trim()) return;
    setLaunchError(undefined);
    const prompt = buildSwarmCoordinatorPrompt(draft);
    const result = await launchAction.run(() => onLaunch(prompt));
    if (result.status === 'completed') {
      onClose();
    } else if (result.status === 'failed') {
      setLaunchError(t('chat.swarm.launch.failed'));
    }
  }, [draft, goal, launchAction, onClose, onLaunch, t]);

  return (
    <BottomSheet
      avoidKeyboard
      closeAction={{ accessibilityLabel: t('common.close') }}
      footer={
        <ContentStack gap="compact">
          {launchError ? <NoticeLine text={launchError} tone="danger" /> : null}
          <ActionRow>
            <Button
              disabled={launchAction.isRunning}
              onPress={onClose}
              testID="swarm-launch-cancel"
              variant="secondary"
            >
              {t('common.cancel')}
            </Button>
            <Button
              disabled={!canConfirm}
              loading={launchAction.isRunning}
              onPress={() => void handleConfirm()}
              testID="swarm-launch-confirm"
            >
              {t('chat.swarm.launch.confirm')}
            </Button>
          </ActionRow>
        </ContentStack>
      }
      onClose={onClose}
      open={open}
      size="large"
      testID="swarm-launch-sheet"
      title={t('chat.swarm.launch.title')}
    >
      <SheetContent layout="details">
        <Swarm.LaunchCard
          goal={goal}
          goalLabel={t('chat.swarm.launch.goalLabel')}
          goalPlaceholder={t('chat.swarm.launch.goalPlaceholder')}
          onChangeGoal={setGoal}
          rosterLabel={t('chat.swarm.launch.rosterPreview', { count: workerPreviews.length })}
          subtitle={t('chat.swarm.launch.subtitle')}
          templates={templateOptions}
          templatesLabel={t('chat.swarm.launch.templatesLabel')}
          testID="swarm-launch-card"
          workers={workerPreviews}
        />
      </SheetContent>
    </BottomSheet>
  );
}
