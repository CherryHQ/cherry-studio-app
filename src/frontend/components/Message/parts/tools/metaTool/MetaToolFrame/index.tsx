import { MessagePart } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';

import { useI18n } from '@/frontend/i18n';

import { DeferredToolOutputBoundary } from '../../DeferredToolOutputBoundary';
import {
  getToolDisplayState,
  getToolStatusTone,
  type ToolMessagePart,
  type ToolPartDetailProps,
} from '../../toolPartState';
import { getMetaToolStatusText, META_TOOL_TITLE_KEYS, type MetaToolName } from '../metaToolState';

type MetaToolFrameProps = ToolPartDetailProps & {
  children: (resolvedPart: ToolMessagePart) => ReactNode;
  toolName: MetaToolName;
};

export function MetaToolFrame({ children, toolName, ...detailProps }: MetaToolFrameProps) {
  const { part } = detailProps;
  const { t } = useI18n();

  return (
    <MessagePart.Tool
      state={getToolDisplayState(part)}
      statusText={getMetaToolStatusText(part, toolName, t)}
      statusTone={getToolStatusTone(part)}
      testID="meta-tool-part"
      title={t(META_TOOL_TITLE_KEYS[toolName])}
    >
      <DeferredToolOutputBoundary {...detailProps}>{children}</DeferredToolOutputBoundary>
    </MessagePart.Tool>
  );
}
