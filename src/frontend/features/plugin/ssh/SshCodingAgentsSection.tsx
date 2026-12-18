import PlayIcon from '@cherrystudio/app-icons/icons/play';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import TerminalIcon from '@cherrystudio/app-icons/icons/terminal';
import {
  Badge,
  Button,
  Glyph,
  Input,
  Section,
  Tabs,
  TextField,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  PERMISSION_LABEL_KEYS,
  useSshCodingAgentHost,
  useSshCodingAgentModule,
} from '@/frontend/appShell/conversation/sshAgent';
import { sshAgentChatHref } from '@/frontend/appShell/navigation/chat';
import { useSshAction } from '@/frontend/hooks/ssh';
import {
  SSH_CODING_AGENT_PERMISSION_MODES,
  type SshCodingAgentEngineId,
  type SshCodingAgentPermissionMode,
  type SshCodingAgentProbedEngine,
} from '@/shared/contracts/sshCodingAgent';
import type { SshProfile } from '@/shared/data/types/ssh';

const AUTH_STATUS_LABEL_KEYS = {
  authenticated: 'sshCodingAgent.auth.ready',
  'needs-login': 'sshCodingAgent.auth.loginRequired',
  unknown: 'sshCodingAgent.auth.unknown',
} as const;

export function SshCodingAgentsSection({
  profile,
  canConnect,
  disabled = false,
}: {
  profile: SshProfile;
  canConnect: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const sshCodingAgent = useSshCodingAgentModule();
  const hostSnapshot = useSshCodingAgentHost(profile.id);
  const action = useSshAction();

  const [workingDirectory, setWorkingDirectory] = useState(profile.remoteDirectory || '.');
  const [permissionMode, setPermissionMode] = useState<SshCodingAgentPermissionMode>('read-only');
  const [customAcpCommand, setCustomAcpCommand] = useState('');

  const catalog = sshCodingAgent.listEngineCatalog();
  const isBusy = disabled || action.busy || hostSnapshot?.probeState === 'probing';
  const probedByEngine = new Map<SshCodingAgentEngineId, SshCodingAgentProbedEngine>(
    (hostSnapshot?.report?.engines ?? []).map((entry) => [entry.engineId, entry]),
  );

  const handleProbe = async () => {
    const trimmedCwd = workingDirectory.trim() || '.';
    if (trimmedCwd !== '.' && !trimmedCwd.startsWith('/')) {
      toast.show({ label: t('sshCodingAgent.error.invalidDirectory'), variant: 'danger' });
      return;
    }
    await action.run((signal) =>
      sshCodingAgent.probeHost(
        profile.id,
        {
          workingDirectory: trimmedCwd,
          ...(customAcpCommand.trim() ? { customAcpCommand: customAcpCommand.trim() } : {}),
        },
        signal,
      ),
    );
  };

  const handleStartSession = async (engineId: SshCodingAgentEngineId) => {
    const trimmedCwd = workingDirectory.trim() || '.';
    if (trimmedCwd !== '.' && !trimmedCwd.startsWith('/')) {
      toast.show({ label: t('sshCodingAgent.error.invalidDirectory'), variant: 'danger' });
      return;
    }
    if (engineId === 'acp' && !customAcpCommand.trim()) {
      toast.show({ label: t('sshCodingAgent.error.customAcpRequired'), variant: 'danger' });
      return;
    }
    const created = await action.run((signal) =>
      sshCodingAgent.startSession(
        {
          profileId: profile.id,
          engineId,
          workingDirectory: trimmedCwd,
          permissionMode,
          ...(engineId === 'acp' ? { customAcpCommand: customAcpCommand.trim() } : {}),
        },
        signal,
      ),
    );
    if (!created) return;
    router.push(
      sshAgentChatHref({
        profileId: profile.id,
        engineId: created.engineId,
        sessionId: created.sessionId,
      }),
    );
  };

  const gitInfo = hostSnapshot?.report?.git;
  const supervisorLabel = hostSnapshot?.report
    ? hostSnapshot.report.tmuxAvailable
      ? 'tmux'
      : hostSnapshot.report.nohupAvailable
        ? 'nohup'
        : t('sshCodingAgent.supervisor.none')
    : undefined;
  const hostSummaryLine = hostSnapshot?.report
    ? [
        hostSnapshot.report.os,
        supervisorLabel
          ? t('sshCodingAgent.supervisor.label', { supervisor: supervisorLabel })
          : null,
        gitInfo?.isGitRepo && gitInfo.branch
          ? gitInfo.dirty
            ? `${gitInfo.branch}*`
            : gitInfo.branch
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : undefined;

  return (
    <ContentStack gap="group" testID="ssh-coding-agents-section">
      <Inline gap="compact" justify="between">
        <ContentStack gap="tight" size="remaining">
          <Typography.Heading>{t('sshCodingAgent.sectionTitle')}</Typography.Heading>
          <Typography.Description>{t('sshCodingAgent.sectionDescription')}</Typography.Description>
        </ContentStack>
        <Button
          variant="secondary"
          size="sm"
          disabled={!canConnect || isBusy}
          loading={hostSnapshot?.probeState === 'probing'}
          icon={<Glyph icon={RefreshCwIcon} size="inherit" />}
          onPress={() => void handleProbe()}
          testID="ssh-coding-agents-probe"
        >
          {t(hostSnapshot?.report ? 'sshCodingAgent.rescan' : 'sshCodingAgent.scan')}
        </Button>
      </Inline>

      {!canConnect ? (
        <Typography.Caption>{t('sshCodingAgent.verifyHostFirst')}</Typography.Caption>
      ) : null}

      {hostSummaryLine ? (
        <Typography.Caption format="code" numberOfLines={1}>
          {hostSummaryLine}
        </Typography.Caption>
      ) : null}

      <TextField label={t('sshCodingAgent.workingDirectory')} disabled={isBusy}>
        <Input
          accessibilityLabel={t('sshCodingAgent.workingDirectory')}
          value={workingDirectory}
          onChangeText={setWorkingDirectory}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={4096}
          testID="ssh-coding-agents-cwd"
        />
      </TextField>

      <TextField label={t('sshCodingAgent.permission.title')} disabled={isBusy}>
        <Tabs<SshCodingAgentPermissionMode>
          accessibilityLabel={t('sshCodingAgent.permission.title')}
          items={SSH_CODING_AGENT_PERMISSION_MODES.map((mode) => ({
            value: mode,
            label: t(PERMISSION_LABEL_KEYS[mode]),
            disabled: isBusy,
          }))}
          value={permissionMode}
          onValueChange={setPermissionMode}
        />
      </TextField>

      <Section title={t('sshCodingAgent.enginesTitle')}>
        {catalog.map((engine) => {
          const probed = probedByEngine.get(engine.id);
          const isCustomAcp = engine.id === 'acp';
          const isInstalled = isCustomAcp
            ? Boolean(customAcpCommand.trim()) || Boolean(probed?.installed)
            : Boolean(probed?.installed);
          const needsLogin = probed?.installed && probed.authStatus === 'needs-login';
          const detailLine = probed?.installed
            ? [
                probed.version ?? engine.defaultBinary,
                !needsLogin ? t(AUTH_STATUS_LABEL_KEYS[probed.authStatus]) : null,
                probed.binaryPath,
              ]
                .filter(Boolean)
                .join(' · ')
            : isCustomAcp
              ? t('sshCodingAgent.customAcpHint')
              : hostSnapshot?.report
                ? t('sshCodingAgent.notInstalled')
                : engine.defaultBinary;
          const supportsMode = engine.capabilities.permissionModes.includes(permissionMode);
          const canLaunch =
            supportsMode && canConnect && !isBusy && (isInstalled || !hostSnapshot?.report);

          return (
            <Section.Item
              key={engine.id}
              density="comfortable"
              label={
                <Inline gap="compact" wrap>
                  <Typography.Compact emphasis="medium">{engine.displayName}</Typography.Compact>
                  {!supportsMode ? (
                    <Badge
                      label={engine.capabilities.permissionModes
                        .map((mode) => t(PERMISSION_LABEL_KEYS[mode]))
                        .join(' / ')}
                      tone="neutral"
                    />
                  ) : null}
                  {needsLogin ? (
                    <Badge label={t(AUTH_STATUS_LABEL_KEYS['needs-login'])} tone="warning" />
                  ) : null}
                </Inline>
              }
              description={
                <Typography.Caption
                  numberOfLines={2}
                  format={probed?.installed ? 'code' : undefined}
                >
                  {detailLine}
                </Typography.Caption>
              }
              trailing={
                <Button
                  size="sm"
                  variant={probed?.installed ? 'default' : 'secondary'}
                  disabled={!canLaunch}
                  icon={<Glyph icon={PlayIcon} size="inherit" />}
                  onPress={() => void handleStartSession(engine.id)}
                  testID={`ssh-coding-agent-start-${engine.id}`}
                >
                  {t('sshCodingAgent.start')}
                </Button>
              }
            />
          );
        })}
      </Section>

      <TextField label={t('sshCodingAgent.customAcpCommand')} disabled={isBusy}>
        <Input
          accessibilityLabel={t('sshCodingAgent.customAcpCommand')}
          placeholder={t('sshCodingAgent.customAcpPlaceholder')}
          value={customAcpCommand}
          onChangeText={setCustomAcpCommand}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={1024}
          testID="ssh-coding-agents-acp-command"
        />
      </TextField>

      {hostSnapshot && hostSnapshot.sessions.length > 0 ? (
        <Section title={t('sshCodingAgent.sessionsTitle')}>
          {hostSnapshot.sessions.map((session) => {
            const isActive =
              session.state === 'starting' ||
              session.state === 'running' ||
              session.state === 'awaiting-approval' ||
              session.state === 'awaiting-input';
            return (
              <Section.Item
                key={session.sessionId}
                density="compact"
                leading={<Glyph icon={TerminalIcon} size="inline" tone="muted" />}
                label={
                  <Typography.Compact numberOfLines={1}>
                    {session.title || session.engineId}
                  </Typography.Compact>
                }
                description={
                  <Typography.Caption numberOfLines={1} format="code">
                    {`${session.workingDirectory} · ${t(PERMISSION_LABEL_KEYS[session.permissionMode])}`}
                  </Typography.Caption>
                }
                trailing={
                  isActive ? (
                    <Badge
                      label={session.supervisor}
                      tone={
                        session.state === 'running' || session.state === 'starting'
                          ? 'positive'
                          : 'warning'
                      }
                    />
                  ) : undefined
                }
                showChevron
                onPress={() =>
                  router.push(
                    sshAgentChatHref({
                      profileId: profile.id,
                      engineId: session.engineId,
                      sessionId: session.sessionId,
                    }),
                  )
                }
                testID={`ssh-coding-agent-session-${session.sessionId}`}
              />
            );
          })}
        </Section>
      ) : null}
    </ContentStack>
  );
}
