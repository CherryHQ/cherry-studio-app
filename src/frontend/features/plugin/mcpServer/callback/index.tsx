import { ContentState, useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';

import { useAuthorizationReturn } from '@/frontend/appShell/navigation';
import { useBackendModule } from '@/frontend/data';
import { useApplyMcpOAuthChange } from '@/frontend/hooks/mcp/useMcpServers';
import { useI18n } from '@/frontend/i18n';
import { McpAuthorizationError } from '@/shared/contracts/mcp';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { describeMcpError, mcpErrorSummary, getMcpErrorLogContext } from '../mcpServerForm';

const logger = loggerService.withContext('McpOAuthCallbackScreen');

/** Navigation fallback for native auth sessions. Codes leave the route before exchange starts. */
export function McpOAuthCallbackScreen() {
  const mcp = useBackendModule('mcp');
  const router = useRouter();
  const applyOAuthChange = useApplyMcpOAuthChange();
  const { toast } = useToast();
  const { t } = useI18n();
  useAuthorizationReturn(
    (url) => {
      if (!url) return;
      router.dismissTo('/plugins');
      void mcp
        .receiveOAuthCallback(url)
        .then(async (server) => {
          if (!server) return;
          await applyOAuthChange(server);
        })
        .catch((error: unknown) => {
          if (error instanceof McpAuthorizationError && error.code === 'cancelled') return;
          const failure = describeMcpError(error, 'connect');
          logger.error('Failed to complete MCP OAuth callback', getMcpErrorLogContext(error));
          toast.show({
            label: mcpErrorSummary(t, failure),
            variant: 'danger',
          });
        });
    },
    { waitForLink: true },
  );
  return <ContentState.Loading title={t('plugins.authorization.returning')} />;
}
