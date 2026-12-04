import { formatMessagePartValue } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { MessageDetailText, MessageDetailValue } from '@/frontend/components/MessageDetail';

import { isRecord, type ToolPartDetailProps } from '../toolPartState';
import { MetaToolFrame } from './MetaToolFrame';

type MetaToolInspectPartProps = ToolPartDetailProps & {
  toolName: 'tool_describe' | 'tool_inspect';
};

export function MetaToolInspectPart({ toolName, ...detailProps }: MetaToolInspectPartProps) {
  return (
    <MetaToolFrame {...detailProps} toolName={toolName}>
      {(resolvedPart) => <MetaToolInspectPartContent part={resolvedPart} toolName={toolName} />}
    </MetaToolFrame>
  );
}

function MetaToolInspectPartContent({
  part,
  toolName,
}: Pick<MetaToolInspectPartProps, 'part' | 'toolName'>) {
  const { t } = useTranslation();
  const input = isRecord(part.input) ? part.input : undefined;

  return (
    <>
      {toolName === 'tool_inspect' && part.state === 'output-available' ? (
        <MessageDetailText
          title={t('chat.tool.jsdoc')}
          value={formatMessagePartValue(part.output, Number.POSITIVE_INFINITY)}
        />
      ) : null}
      {part.state === 'output-error' ? (
        <MessageDetailText tone="danger" title={t('chat.tool.error')} value={part.errorText} />
      ) : null}
      <MessageDetailValue title={t('chat.tool.arguments')} value={input} />
    </>
  );
}
