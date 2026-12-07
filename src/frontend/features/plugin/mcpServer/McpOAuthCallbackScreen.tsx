import { ContentState, useToast } from '@cherrystudio/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useAuthorizationReturn } from '@/frontend/appShell/navigation';
import { queryKeys, useBackendModule } from '@/frontend/data';
import { McpAuthorizationError } from '@/shared/contracts/mcp';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { describeMcpError } from './mcpServerForm';

const logger = loggerService.withContext('McpOAuthCallbackScreen');

/** Navigation fallback for native auth sessions. Codes leave the route before exchange starts. */
export function McpOAuthCallbackScreen() {
  const mcp = useBackendModule('mcp');
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation();
  useAuthorizationReturn(
    (url) => {
      if (!url) return;
      router.replace('/plugins');
      void mcp
        .receiveOAuthCallback(url)
        .then(async (server) => {
          if (!server) return;
          queryClient.setQueryData(queryKeys.mcpServers.detail(server.id), server);
          await queryClient.invalidateQueries({ queryKey: queryKeys.mcpServers.all() });
          await queryClient.invalidateQueries({ queryKey: queryKeys.mcpServers.tools(server.id) });
        })
        .catch((error: unknown) => {
          if (error instanceof McpAuthorizationError && error.code === 'cancelled') return;
          const failure = describeMcpError(error, 'connect');
          logger.error('Failed to complete MCP OAuth callback', {
            detail: failure.technicalDetail,
            error,
          });
          toast.show({
            label: t(failure.summaryKey, failure.summaryParams),
            variant: 'danger',
          });
        });
    },
    { waitForLink: true },
  );
  return <ContentState.Loading title={t('plugins.authorization.returning')} />;
}
