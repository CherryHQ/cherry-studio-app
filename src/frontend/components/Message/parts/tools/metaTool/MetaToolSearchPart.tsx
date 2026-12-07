import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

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
        <Text className="text-muted-foreground text-sm" selectable>
          {t('chat.metaToolSearch.noResults')}
        </Text>
      ) : null}
      {namespaces.map((group) => (
        <View className="gap-1.5" key={group.namespace}>
          {group.namespace ? (
            <Text className="font-medium text-muted-foreground text-sm" selectable>
              {group.namespace} ({group.tools.length})
            </Text>
          ) : null}
          <View className="gap-1">
            {group.tools.map((tool) => (
              <View
                className="flex-row items-center gap-2 py-0.5"
                key={`${group.namespace}-${tool.name}`}
                testID="meta-tool-search-result"
              >
                <View className="size-1.5 shrink-0 rounded-full bg-muted-foreground" />
                <Text className="min-w-0 flex-1 font-mono text-foreground text-sm" selectable>
                  {tool.name}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ))}
      {part.state === 'output-error' ? (
        <MessageDetailText tone="danger" title={t('chat.tool.error')} value={part.errorText} />
      ) : null}
      <MessageDetailValue title={t('chat.tool.arguments')} value={input} />
    </>
  );
}
