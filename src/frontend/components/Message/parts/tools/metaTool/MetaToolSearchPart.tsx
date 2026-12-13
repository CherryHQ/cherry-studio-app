import { Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { MessageDetailText, MessageDetailValue } from '@/frontend/components/MessageDetail';

import { isRecord, type ToolMessagePart, type ToolPartDetailProps } from '../toolPartState';
import { MetaToolFrame } from './MetaToolFrame';
import { parseToolSearchNamespaces } from './metaToolState';

export function MetaToolSearchPart(detailProps: ToolPartDetailProps) {
  return (
    <MetaToolFrame {...detailProps} toolName="tool_search">
      {(resolvedPart) => <MetaToolSearchPartContent part={resolvedPart} />}
    </MetaToolFrame>
  );
}

function MetaToolSearchPartContent({ part }: { part: ToolMessagePart }) {
  const { t } = useTranslation();
  const input = isRecord(part.input) ? part.input : undefined;
  const namespaces =
    part.state === 'output-available' ? parseToolSearchNamespaces(part.output) : [];

  return (
    <>
      {part.state === 'output-available' && namespaces.length === 0 ? (
        <Typography.Description selectable>
          {t('chat.metaToolSearch.noResults')}
        </Typography.Description>
      ) : null}
      {namespaces.map((group) => (
        <ContentStack gap="snug" key={group.namespace}>
          {group.namespace ? (
            <Typography.Description emphasis="medium" selectable>
              {group.namespace} ({group.tools.length})
            </Typography.Description>
          ) : null}
          <ContentStack gap="tight">
            {group.tools.map((tool) => (
              <View
                className="flex-row items-center gap-2 py-0.5"
                key={`${group.namespace}-${tool.name}`}
                testID="meta-tool-search-result"
              >
                <View className="size-1.5 shrink-0 rounded-full bg-muted-foreground" />
                <Typography.Compact fit="remaining" format="code" selectable>
                  {tool.name}
                </Typography.Compact>
              </View>
            ))}
          </ContentStack>
        </ContentStack>
      ))}
      {part.state === 'output-error' ? (
        <MessageDetailText tone="danger" title={t('chat.tool.error')} value={part.errorText} />
      ) : null}
      <MessageDetailValue title={t('chat.tool.arguments')} value={input} />
    </>
  );
}
