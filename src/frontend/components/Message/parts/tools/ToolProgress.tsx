import { Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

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
        return (
          <ContentStack key={call.id} gap="item">
            <View className="flex-row flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <Typography.Compact emphasis="medium" fit="compress">
                {display ? t(display.titleKey) : (call.title ?? call.name)}
              </Typography.Compact>
              <Typography.Caption tone={call.status === 'error' ? 'error' : 'muted'}>
                {labels[call.status]}
              </Typography.Caption>
            </View>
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
