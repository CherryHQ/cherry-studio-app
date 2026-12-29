import { BottomSheet, Section } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Keyboard } from 'react-native';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { AgentMemoryManager } from '@/frontend/components/AgentMemoryManager';
import { useAgentMemorySummary } from '@/frontend/hooks/agent';
import { useI18n } from '@/frontend/i18n';

type AgentMemorySectionProps = {
  agentId?: string;
  memoryEnabled: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  presentation: 'page' | 'sheet';
};

/**
 * Exposes the per-Agent private memory switch and entry count inside `AgentEditor`.
 * Callers omit this section in pure mode, where injected memory is disabled.
 */
export function AgentMemorySection({
  agentId,
  memoryEnabled,
  onToggleEnabled,
  presentation,
}: AgentMemorySectionProps) {
  const { t } = useI18n();
  const router = useRouter();
  const [isManagerOpen, setIsManagerOpen] = useState(false);
  const { isLoading, summary } = useAgentMemorySummary(agentId);

  const entryCount = summary?.entryCount ?? 0;
  const openManager = () => {
    if (!agentId) return;
    Keyboard.dismiss();
    if (presentation === 'sheet') {
      setIsManagerOpen(true);
    } else {
      router.push(destinations.agentMemory({ agentId }));
    }
  };

  return (
    <>
      <Section
        footer={t(
          memoryEnabled ? 'agent.memory.enabledDescription' : 'agent.memory.disabledDescription',
        )}
        title={t('agent.memory.section')}
      >
        <Section.SwitchItem
          label={t('agent.memory.toggleLabel')}
          onValueChange={onToggleEnabled}
          testID="agent-memory-toggle"
          value={memoryEnabled}
        />
        {agentId ? (
          <Section.Item
            label={t('agent.memory.manage')}
            onPress={openManager}
            showChevron
            testID="agent-memory-manage"
            trailing={
              <Section.Value>
                {isLoading
                  ? t('agent.memory.loading')
                  : t('agent.memory.entryCount', { count: entryCount })}
              </Section.Value>
            }
          />
        ) : null}
      </Section>
      {agentId && presentation === 'sheet' ? (
        <BottomSheet
          avoidKeyboard
          onClose={() => setIsManagerOpen(false)}
          open={isManagerOpen}
          presentation="default"
          size="full"
          testID="agent-memory-sheet"
          title={t('agent.memory.title')}
        >
          <AgentMemoryManager
            agentId={agentId}
            inSheet
            memoryEnabled={memoryEnabled}
            onToggleEnabled={onToggleEnabled}
          />
        </BottomSheet>
      ) : null}
    </>
  );
}
