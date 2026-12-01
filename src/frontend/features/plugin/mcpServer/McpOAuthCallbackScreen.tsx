import { ContentState, useToast } from '@cherrystudio/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useAuthorizationReturn } from '@/frontend/appShell/navigation';
import { queryKeys, useBackendModule } from '@/frontend/data';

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
        .catch(() => {
          toast.show({ label: t('settings.mcp.oauth.errors.invalid_response'), variant: 'danger' });
        });
    },
    { waitForLink: true },
  );
  return <ContentState.Loading title={t('plugins.authorization.returning')} />;
}
