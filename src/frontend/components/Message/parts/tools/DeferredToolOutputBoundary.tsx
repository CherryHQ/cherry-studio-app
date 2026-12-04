import { ContentState } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { hydrateDeferredToolPart } from '@/frontend/utils/agentToolOutput';
import type { AgentReadToolOutputInput } from '@/shared/contracts/agent';

import type { ToolPartDetailProps, ToolMessagePart } from './toolPartState';

type DeferredToolOutputBoundaryProps = ToolPartDetailProps & {
  children: (resolvedPart: ToolMessagePart) => ReactNode;
};

/** Mount inside the detail sheet so closed tool rows never subscribe to the full output. */
export function DeferredToolOutputBoundary({
  part,
  sessionId,
  messageId,
  partId,
  children,
}: DeferredToolOutputBoundaryProps) {
  const ref = part.deferredToolResult;
  if (!ref) return <>{children(part)}</>;

  const lookup = {
    sessionId: ref.sessionId ?? sessionId,
    messageId: ref.messageId ?? messageId,
    toolCallId: ref.toolCallId ?? part.toolCallId,
    partId: ref.partId ?? partId,
  };
  return (
    <DeferredToolOutputHydrator lookup={lookup} part={part}>
      {children}
    </DeferredToolOutputHydrator>
  );
}

function DeferredToolOutputHydrator({
  lookup,
  part,
  children,
}: Pick<DeferredToolOutputBoundaryProps, 'part' | 'children'> & {
  lookup: AgentReadToolOutputInput;
}) {
  const { t } = useTranslation();
  const agent = useBackendModule('agent');
  const query = useQuery({
    queryKey: [
      'agent-tool-output',
      lookup.sessionId,
      lookup.messageId,
      lookup.toolCallId,
      lookup.partId,
    ],
    queryFn: async ({ signal }) => {
      signal.throwIfAborted();
      const detail = await agent.readToolOutput(lookup);
      signal.throwIfAborted();
      return detail;
    },
    networkMode: 'always',
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  if (query.isPending || (query.isFetching && !query.data)) return <ContentState.Loading />;
  if (query.isError || !query.data) {
    return (
      <ContentState.Error
        title={t('chat.tool.callError')}
        primaryAction={{ children: t('common.retry'), onPress: () => void query.refetch() }}
      />
    );
  }
  return <>{children(hydrateDeferredToolPart(part, query.data.output))}</>;
}
