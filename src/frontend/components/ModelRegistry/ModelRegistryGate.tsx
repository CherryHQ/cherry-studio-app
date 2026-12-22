import { ContentState } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useQuery } from '@tanstack/react-query';
import { useRef, type PropsWithChildren, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { queryKeys, useBackendModule } from '@/frontend/data';

/**
 * Model workflows wait for a saved or downloaded catalog; other app surfaces stay usable.
 *
 * A full-screen route whose content renders its own header passes `header`, so the loading and
 * failure states keep the route's title and back control.
 */
export function ModelRegistryGate({ children, header }: PropsWithChildren<{ header?: ReactNode }>) {
  const { t } = useTranslation();
  const providers = useBackendModule('providers');
  const forceRetryRef = useRef(false);
  const ready = useQuery({
    queryKey: queryKeys.providers.registryReady(),
    queryFn: async () => {
      const force = forceRetryRef.current;
      forceRetryRef.current = false;
      await providers.ensureRegistryReady(force ? { force: true } : undefined);
      return true;
    },
    retry: false,
    staleTime: Infinity,
  });

  if (ready.data) return children;

  return (
    <>
      {header}
      <StateRegion placement="fill" spacing="sheet">
        {ready.isFetching || ready.isPending ? (
          <ContentState.Loading title={t('models.registry.loading')} />
        ) : (
          <ContentState.Error
            title={t('models.registry.failed')}
            description={t('models.registry.downloadRequired')}
            primaryAction={{
              children: t('common.retry'),
              onPress: () => {
                forceRetryRef.current = true;
                void ready.refetch();
              },
            }}
          />
        )}
      </StateRegion>
    </>
  );
}
