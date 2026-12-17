import {
  Badge,
  BottomSheet,
  Button,
  Section,
  SheetContent,
  Tabs,
  Typography,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  SSH_CODING_AGENT_PERMISSION_MODES,
  SSH_CODING_AGENT_REASONING_EFFORTS,
  type SshCodingAgentConversation,
  type SshCodingAgentConversationState,
  type SshCodingAgentPermissionMode,
  type SshCodingAgentReasoningEffort,
} from '@/shared/contracts/sshCodingAgent';

const PERMISSION_LABEL_KEYS = {
  ask: 'sshCodingAgent.permission.ask',
  'auto-edit': 'sshCodingAgent.permission.autoEdit',
  plan: 'sshCodingAgent.permission.plan',
  'read-only': 'sshCodingAgent.permission.readOnly',
} as const satisfies Record<SshCodingAgentPermissionMode, string>;

const EFFORT_LABEL_KEYS = {
  low: 'sshCodingAgent.effort.low',
  medium: 'sshCodingAgent.effort.medium',
  high: 'sshCodingAgent.effort.high',
  max: 'sshCodingAgent.effort.max',
} as const satisfies Record<SshCodingAgentReasoningEffort, string>;

export function SshAgentSessionSheet({
  conversation,
  engineDisplayName,
  open,
  onClose,
  onClosed,
  onStopSession,
  state,
}: {
  conversation: SshCodingAgentConversation;
  engineDisplayName: string;
  open: boolean;
  onClose(): void;
  onClosed(): void;
  onStopSession(): Promise<void>;
  state: SshCodingAgentConversationState;
}) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const handlePermissionChange = async (mode: SshCodingAgentPermissionMode) => {
    if (mode === state.permissionMode || busy) return;
    setBusy(true);
    try {
      await conversation.setPermissionMode(mode);
    } catch {
      toast.show({ label: t('sshCodingAgent.error.controlFailed'), variant: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const handleEffortChange = async (effort: SshCodingAgentReasoningEffort) => {
    if (effort === state.reasoningEffort || busy) return;
    setBusy(true);
    try {
      await conversation.setReasoningEffort(effort);
    } catch {
      toast.show({ label: t('sshCodingAgent.error.controlFailed'), variant: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const handleResync = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await conversation.refresh();
      toast.show({ label: t('sshCodingAgent.resynced'), variant: 'success' });
    } catch {
      toast.show({ label: t('sshCodingAgent.error.resyncFailed'), variant: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const handleStopConfirm = () => {
    alert.confirm({
      title: t('sshCodingAgent.stopSessionTitle'),
      description: t('sshCodingAgent.stopSessionDescription'),
      confirmLabel: t('sshCodingAgent.stopSession'),
      role: 'destructive',
      onConfirm: () => {
        setBusy(true);
        void onStopSession()
          .then(() => onClose())
          .catch(() => {
            toast.show({ label: t('sshCodingAgent.error.controlFailed'), variant: 'danger' });
          })
          .finally(() => setBusy(false));
      },
    });
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      onClosed={onClosed}
      size="medium"
      title={t('sshCodingAgent.sessionDetails')}
    >
      <SheetContent>
        <ContentStack gap="group">
          <Section>
            <Section.Item
              label={t('sshCodingAgent.engineLabel')}
              trailing={<Typography.Compact>{engineDisplayName}</Typography.Compact>}
            />
            <Section.Item
              label={t('sshCodingAgent.hostLabel')}
              trailing={<Typography.Compact>{state.profileName}</Typography.Compact>}
            />
            <Section.Item
              label={t('sshCodingAgent.workingDirectory')}
              trailing={
                <Typography.Caption format="code" numberOfLines={1} selectable>
                  {state.workingDirectory}
                </Typography.Caption>
              }
            />
            <Section.Item
              label={t('sshCodingAgent.bridgeLabel')}
              trailing={
                <Inline gap="compact">
                  <Badge label={state.supervisor} tone="neutral" />
                  <Badge label={`#${state.lastSeq}`} tone={state.alive ? 'positive' : 'neutral'} />
                </Inline>
              }
            />
          </Section>

          <ContentStack gap="compact">
            <Typography.Compact emphasis="medium">
              {t('sshCodingAgent.permission.title')}
            </Typography.Compact>
            <Tabs<SshCodingAgentPermissionMode>
              accessibilityLabel={t('sshCodingAgent.permission.title')}
              items={SSH_CODING_AGENT_PERMISSION_MODES.map((mode) => ({
                value: mode,
                label: t(PERMISSION_LABEL_KEYS[mode]),
                disabled: busy,
              }))}
              value={state.permissionMode}
              onValueChange={(mode) => void handlePermissionChange(mode)}
            />
          </ContentStack>

          <ContentStack gap="compact">
            <Typography.Compact emphasis="medium">
              {t('sshCodingAgent.effort.title')}
            </Typography.Compact>
            <Tabs<SshCodingAgentReasoningEffort>
              accessibilityLabel={t('sshCodingAgent.effort.title')}
              items={SSH_CODING_AGENT_REASONING_EFFORTS.map((effort) => ({
                value: effort,
                label: t(EFFORT_LABEL_KEYS[effort]),
                disabled: busy,
              }))}
              value={state.reasoningEffort ?? 'medium'}
              onValueChange={(effort) => void handleEffortChange(effort)}
            />
          </ContentStack>

          <Inline gap="compact">
            <ContentStack size="remaining">
              <Button
                variant="secondary"
                disabled={busy}
                onPress={() => void handleResync()}
                testID="ssh-agent-resync"
              >
                {t('sshCodingAgent.resync')}
              </Button>
            </ContentStack>
            <ContentStack size="remaining">
              <Button
                variant="destructive"
                disabled={busy}
                onPress={handleStopConfirm}
                testID="ssh-agent-stop-session"
              >
                {t('sshCodingAgent.stopSession')}
              </Button>
            </ContentStack>
          </Inline>
        </ContentStack>
      </SheetContent>
    </BottomSheet>
  );
}
