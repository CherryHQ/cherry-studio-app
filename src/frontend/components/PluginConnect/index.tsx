import { Button, ContentState } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useI18n } from '@/frontend/i18n';

import { CredentialConnect } from './CredentialConnect';
import { InteractiveConnect } from './InteractiveConnect';
import type { PluginConnectProps } from './types';

export type { PluginConnectLayoutProps } from './types';

export function PluginConnect({ entry, task, renderLayout }: PluginConnectProps) {
  const { t } = useI18n();
  const [methodId, setMethodId] = useState(entry.authMethods[0]?.id);
  const method = entry.authMethods.find((candidate) => candidate.id === methodId);
  if (!method)
    return renderLayout({
      entry,
      children: <ContentState.Empty title={t('plugins.unavailable')} />,
      action: null,
      alternatives: null,
      testID: 'plugin-connect',
    });
  const alternatives =
    entry.authMethods.length > 1 ? (
      <ContentStack gap="compact">
        {entry.authMethods
          .filter((candidate) => candidate.id !== method.id)
          .map((candidate) => (
            <Button key={candidate.id} variant="ghost" onPress={() => setMethodId(candidate.id)}>
              {t(`plugins.catalog.${entry.id}.authMethods.${candidate.id}.label`)}
            </Button>
          ))}
      </ContentStack>
    ) : null;
  return method.kind === 'interactive' ? (
    <InteractiveConnect
      renderLayout={renderLayout}
      task={task}
      key={method.id}
      entry={entry}
      method={method}
    >
      {alternatives}
    </InteractiveConnect>
  ) : (
    <CredentialConnect
      renderLayout={renderLayout}
      task={task}
      key={method.id}
      entry={entry}
      method={method}
    >
      {alternatives}
    </CredentialConnect>
  );
}
