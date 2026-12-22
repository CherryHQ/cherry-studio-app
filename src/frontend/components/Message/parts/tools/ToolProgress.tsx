import { TaskCard } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { MessageDetailText } from '@/frontend/components/MessageDetail';
import type { AgentToolProgress } from '@/shared/contracts/agent';

import { getBuiltInToolDisplay } from './builtInTool/builtInToolDisplay';

/** The tool calls a script made, in call order; arguments arrive as compact JSON cut for display. */
export function ToolProgress({ progress }: { progress: AgentToolProgress }) {
  const { t } = useTranslation();
  const labels = {
    pending: t('chat.tool.inputReady'),
    running: t('chat.tool.running'),
    ok: t('common.done'),
    error: t('chat.tool.callError'),
    interrupted: t('chat.tool.unfinished'),
  };
  return (
    <ContentStack gap="section">
      {progress.calls.map((call) => {
        const display = getBuiltInToolDisplay(call.name);
        const baseTitle = display ? t(display.titleKey) : (call.title ?? call.name);
        return (
          <ContentStack key={call.id} gap="item">
            <TaskCard.Progress
              title={call.subject ? `${baseTitle} · ${call.subject}` : baseTitle}
              status={labels[call.status]}
              failed={call.status === 'error'}
            />
            <MessageDetailText
              language="json"
              title={t('chat.tool.arguments')}
              value={call.args}
              variant="code"
            />
          </ContentStack>
        );
      })}
    </ContentStack>
  );
}
