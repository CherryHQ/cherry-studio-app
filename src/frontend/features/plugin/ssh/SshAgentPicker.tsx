import { ContentState } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { AgentPickerSheet } from '@/frontend/components/AgentPicker';
import { useAgentsApi } from '@/frontend/hooks/agent';
import { formatSshTarget } from '@/frontend/hooks/ssh';
import type { SshProfile } from '@/shared/data/types/ssh';

export function SshAgentPicker({
  profile,
  open,
  onClose,
  onClosed,
  onSelect,
}: {
  profile: SshProfile;
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
  onSelect: (agentId: string) => void;
}) {
  const { t } = useTranslation();
  const agents = useAgentsApi();
  const available = agents.agents.filter((agent) => agent.mode === 'standard');
  return (
    <AgentPickerSheet
      description={`${formatSshTarget(profile, t)}\n${t('ssh.permissions.chatNotice')}`}
      catalog={{
        items: available.map((agent) => ({
          ...agent,
          configuration: agent.model ? ('available' as const) : ('unavailable' as const),
        })),
        isLoading: agents.isLoading,
        isError: !!agents.error,
        refetch: agents.refetch,
      }}
      emptyState={<ContentState.Empty title={t('ssh.noAgents')} />}
      onClose={onClose}
      onClosed={onClosed}
      onSelect={onSelect}
      open={open}
      testID="ssh-agent-picker"
      title={t('ssh.useWithAi')}
    />
  );
}
