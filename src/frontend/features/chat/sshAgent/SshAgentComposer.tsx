import SlidersHorizontalIcon from '@cherrystudio/app-icons/icons/sliders-horizontal';
import TerminalIcon from '@cherrystudio/app-icons/icons/terminal';
import {
  ActionMenu,
  Badge,
  Composer,
  ComposerNotice,
  Glyph,
  type MenuItem,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useSshAgentComposerDraft } from '@/frontend/appShell/conversation/sshAgent';
import {
  ComposerSurface,
  useComposerActions,
  useComposerState,
} from '@/frontend/components/Composer';
import {
  SSH_CODING_AGENT_PERMISSION_MODES,
  type SshCodingAgentConversation,
  type SshCodingAgentConversationState,
  type SshCodingAgentModule,
  type SshCodingAgentPermissionMode,
  type SshCodingAgentSendMode,
} from '@/shared/contracts/sshCodingAgent';

import { ChatInputSurface } from '../components/ChatInput';

const PERMISSION_LABEL_KEYS = {
  ask: 'sshCodingAgent.permission.ask',
  'auto-edit': 'sshCodingAgent.permission.autoEdit',
  plan: 'sshCodingAgent.permission.plan',
  'read-only': 'sshCodingAgent.permission.readOnly',
} as const satisfies Record<SshCodingAgentPermissionMode, string>;

export function SshAgentComposer({
  conversation,
  draftKey,
  module,
  onOpenSettings,
  state,
}: {
  conversation: SshCodingAgentConversation;
  draftKey: string;
  module: SshCodingAgentModule;
  onOpenSettings(): void;
  state: SshCodingAgentConversationState;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { draft } = useComposerState();
  const { setDraft } = useComposerActions();
  const [busyMode, setBusyMode] = useState<'steer' | 'queue'>('steer');
  const lifetime = useSshAgentComposerDraft({ module, draftKey, draft });

  const isStreaming =
    state.lifecycleState === 'starting' ||
    state.lifecycleState === 'running' ||
    state.lifecycleState === 'awaiting-approval' ||
    state.lifecycleState === 'awaiting-input';

  const canSend = state.phase !== 'retired' && !state.submitting && Boolean(draft.trim());

  const slashItems = useMemo<readonly MenuItem[]>(
    () => [
      ...state.slashCommands.map((cmd) => ({
        id: `slash:${cmd.name}`,
        label: cmd.argumentHint ? `${cmd.name} ${cmd.argumentHint}` : cmd.name,
        onPress: () => {
          const insertion = cmd.argumentHint ? `${cmd.name} ` : cmd.name;
          setDraft(insertion);
        },
      })),
      ...(isStreaming
        ? [
            {
              id: 'mode-steer',
              group: 'busyMode',
              checked: busyMode === 'steer',
              label: t('sshCodingAgent.sendMode.steer'),
              onPress: () => setBusyMode('steer'),
            },
            {
              id: 'mode-queue',
              group: 'busyMode',
              checked: busyMode === 'queue',
              label: t('sshCodingAgent.sendMode.queue'),
              onPress: () => setBusyMode('queue'),
            },
          ]
        : []),
      ...SSH_CODING_AGENT_PERMISSION_MODES.map((mode) => ({
        id: `perm:${mode}`,
        group: 'permission',
        checked: state.permissionMode === mode,
        label: t(PERMISSION_LABEL_KEYS[mode]),
        onPress: () => {
          void conversation.setPermissionMode(mode).catch(() => {
            if (lifetime.current) {
              toast.show({ label: t('sshCodingAgent.error.controlFailed'), variant: 'danger' });
            }
          });
        },
      })),
    ],
    [
      busyMode,
      conversation,
      isStreaming,
      lifetime,
      setDraft,
      state.permissionMode,
      state.slashCommands,
      t,
      toast,
    ],
  );

  const handleSend = async ({ text }: { text: string }) => {
    const sendMode: SshCodingAgentSendMode = isStreaming ? busyMode : 'send';
    await conversation.send(text, sendMode);
    if (lifetime.current) {
      module.clearDraft(draftKey);
    }
  };

  const handleStop = () => {
    void conversation.cancel().catch(() => {
      if (lifetime.current) {
        toast.show({ label: t('sshCodingAgent.error.controlFailed'), variant: 'danger' });
      }
    });
  };

  return (
    <ContentStack gap="tight">
      {state.queuedPrompts.length > 0 ? (
        <Inline gap="compact" justify="between">
          <Badge
            label={t('sshCodingAgent.queuedCount', { count: state.queuedPrompts.length })}
            tone="neutral"
          />
          <Typography.Caption numberOfLines={1} fit="remaining">
            {state.queuedPrompts[0]}
          </Typography.Caption>
        </Inline>
      ) : null}

      {state.errorCode && state.phase !== 'loading' ? (
        <ComposerNotice.Retry
          title={t('sshCodingAgent.connectionLost')}
          description={t('sshCodingAgent.reconnectDescription', { seq: state.lastSeq })}
          label={t('sshCodingAgent.resync')}
          disabled={state.submitting}
          onPress={() => void conversation.refresh().catch(() => {})}
        />
      ) : null}

      <ComposerSurface
        allowFollowUp
        canSend={canSend}
        streaming={isStreaming}
        getSendErrorLabel={() => t('remoteAgent.sendFailed')}
        onSend={handleSend}
        onStop={handleStop}
      >
        <ChatInputSurface
          attachmentMode="text-only"
          streaming={isStreaming}
          onStop={handleStop}
          placeholder={
            isStreaming
              ? t(
                  busyMode === 'steer'
                    ? 'sshCodingAgent.composer.steerPlaceholder'
                    : 'sshCodingAgent.composer.queuePlaceholder',
                )
              : t('sshCodingAgent.composer.placeholder')
          }
          leadingAction={
            <ActionMenu items={slashItems}>
              <Composer.Action
                accessibilityLabel={t('sshCodingAgent.slashMenu')}
                transparent
                testID="ssh-agent-slash-trigger"
              >
                <Glyph icon={TerminalIcon} size="action" />
              </Composer.Action>
            </ActionMenu>
          }
          trailingAction={
            <Composer.Action
              accessibilityLabel={t('sshCodingAgent.sessionDetails')}
              transparent
              onPress={onOpenSettings}
              testID="ssh-agent-session-settings"
            >
              <Glyph icon={SlidersHorizontalIcon} size="action" />
            </Composer.Action>
          }
        />
      </ComposerSurface>
    </ContentStack>
  );
}
