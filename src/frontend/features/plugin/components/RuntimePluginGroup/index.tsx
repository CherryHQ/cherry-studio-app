import {
  ContentState,
  ProgressBar,
  Section,
  Typography,
  useAlert,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';
import { formatByteSize } from '@/frontend/utils/skillFeedback';
import {
  RuntimePluginError,
  type RuntimeCatalogEntry,
  type RuntimeInstallProgress,
  type RuntimeSelection,
} from '@/shared/contracts/runtimePlugins';

const names = new Map([
  ['linux', 'Linux'],
  ['node', 'Node.js + npm'],
  ['python', 'Python + pip'],
]);

type Catalog = {
  digest: string;
  entries: readonly RuntimeCatalogEntry[];
  selected: RuntimeSelection | null;
  repair: readonly string[];
};

export function RuntimePluginGroup() {
  const runtime = useBackendModule('runtimePlugins');
  const { t, format } = useI18n();
  const { alert } = useAlert();
  const [progress, setProgress] = useState<RuntimeInstallProgress>();
  const [failure, setFailure] = useState<{ entry: RuntimeCatalogEntry; code: string }>();
  const availability = runtime.availability();
  const digest = availability.status === 'supported' ? availability.catalogs[0] : undefined;
  const action = useAsyncAction<string>({ resetKey: digest, cancelOnBackground: true });
  const {
    data: catalog,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['runtimePlugins', digest],
    enabled: !!digest,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    async queryFn({ signal }): Promise<Catalog> {
      if (!digest) throw new RuntimePluginError('unavailable');
      const selected = await runtime.selected(signal);
      const pin = selected?.catalog ?? digest;
      const entries = await runtime.readCatalog(pin, signal);
      const plan = selected ? await runtime.preview(selected, signal) : null;
      const repair =
        plan && plan.status !== 'ready'
          ? (plan.pendingTools ?? plan.releases.map((item) => item.id))
          : [];
      return { digest: pin, entries, selected, repair };
    },
  });
  if (!digest) return null;
  async function choose(current: Catalog, entry: RuntimeCatalogEntry) {
    const { id, version } = entry;
    const outcome = await action.run(
      async ({ signal, isCurrent }) => {
        setFailure(undefined);
        setProgress(undefined);
        const previous = current.selected?.plugins ?? [];
        const selected = {
          catalog: current.digest,
          plugins: [...previous.filter((p) => p.id !== id), { id, version }],
        };
        const plan = await runtime.preview(selected, signal);
        if (!isCurrent()) return;
        const additions = plan.releases.filter(
          (release) =>
            current.repair.includes(release.id) ||
            !previous.some((p) => p.id === release.id && p.version === release.version),
        );
        const approved = await new Promise<boolean>((resolve) => {
          alert.confirm({
            title: t('plugins.runtime.confirm', {
              tools: additions.map((p) => names.get(p.id) ?? p.id).join(' + '),
              size: formatByteSize(plan.downloadBytes, format),
            }),
            confirmLabel: t(
              current.repair.includes(id) ? 'plugins.runtime.repair' : 'plugins.runtime.install',
            ),
            onConfirm: () => resolve(true),
            onCancel: () => resolve(false),
          });
        });
        if (!approved || !isCurrent()) return;
        await runtime.install(selected, signal, (event) => {
          if (isCurrent()) setProgress(event);
        });
        if (isCurrent()) await refetch();
      },
      { kind: id },
    );
    if (outcome.status === 'failed')
      setFailure({
        entry,
        code: outcome.error instanceof RuntimePluginError ? outcome.error.code : 'failed',
      });
  }
  const rows = catalog?.entries.filter((entry, i, all) => {
    const pin = catalog.selected?.plugins.find((p) => p.id === entry.id);
    return pin
      ? pin.version === entry.version
      : all.findIndex((other) => other.id === entry.id) === i;
  });
  const download = progress?.status === 'downloading' ? progress : undefined;
  const stage = download
    ? t('plugins.runtime.downloading', {
        received: formatByteSize(download.receivedBytes, format),
        total: formatByteSize(download.totalBytes, format),
      })
    : progress?.status === 'probing'
      ? t('plugins.runtime.checking')
      : progress
        ? t('plugins.runtime.installing')
        : t('plugins.runtime.preparing');
  return (
    <Section
      title={t('plugins.runtime.title')}
      footer={t(
        availability.status === 'supported' && availability.sharedLinux
          ? 'plugins.runtime.sharedSummary'
          : 'plugins.runtime.summary',
      )}
    >
      {!catalog && !isError ? <ContentState.Loading title={t('plugins.loading')} /> : null}
      {failure || isError ? (
        <ContentState.Error
          title={t(
            failure?.code === 'disk-space' ? 'plugins.runtime.storage' : 'plugins.runtime.failed',
          )}
          primaryAction={{
            children: t('common.retry'),
            onPress: () => {
              if (failure && catalog) void choose(catalog, failure.entry);
              else void refetch();
            },
          }}
        />
      ) : null}
      {catalog &&
        rows?.map((entry) => {
          const installed = catalog.selected?.plugins.some((p) => p.id === entry.id);
          const ready = installed && !catalog.repair.includes(entry.id);
          const busy = action.kind === entry.id;
          const label = names.get(entry.id) ?? entry.id;
          const status = busy
            ? t('common.cancel')
            : ready
              ? t('plugins.runtime.installed')
              : installed
                ? t('plugins.runtime.repair')
                : t('plugins.runtime.install');
          return (
            <Section.Item
              key={entry.id}
              label={label}
              accessibilityLabel={(busy ? [label, stage, status] : [label, status]).join(', ')}
              description={
                !busy ? (
                  entry.version
                ) : download ? (
                  <ContentStack gap="tight">
                    <Typography.Description>{stage}</Typography.Description>
                    <ProgressBar
                      label={stage}
                      percent={Math.floor((100 * download.receivedBytes) / download.totalBytes)}
                    />
                  </ContentStack>
                ) : (
                  <ProgressBar layout="dialog" label={stage} percent={null} />
                )
              }
              showChevron={false}
              disabled={action.isRunning && !busy}
              onPress={busy ? action.cancel : ready ? undefined : () => void choose(catalog, entry)}
              trailing={
                <Typography.Compact tone={ready ? 'success' : 'default'}>
                  {status}
                </Typography.Compact>
              }
            />
          );
        })}
    </Section>
  );
}
