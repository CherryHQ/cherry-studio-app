import { Badge, Button, ContentState, Section, Typography } from '@cherrystudio/ui/components';
import {
  ContentStack,
  Inline,
  PageContainer,
  ScrollPage,
  StateRegion,
} from '@cherrystudio/ui/layout';
import { useQuery as useTanStackQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import {
  formatMiniAppPermissionLabel,
  MiniAppIcon,
  MiniAppInstallSheet,
} from '@/frontend/components/MiniApp';
import { useMiniApp, useMiniAppInstaller } from '@/frontend/hooks/miniApps';
import { evaluateMiniAppUpdateEligibility, resolveLocalizedText } from '@/shared/miniApp';

import type { FileViewerSource } from '../fileViewerSource';
import { FileViewerHeader } from './FileViewerHeader';

export function FileMiniAppViewer({ file }: { file: FileViewerSource }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const installer = useMiniAppInstaller(t);

  const { installing } = installer;
  const source = {
    kind: 'file',
    uri: file.uri,
    filename: file.entry.filename,
    fileEntryId: file.kind === 'managed' ? file.entry.id : undefined,
  } as const;
  const previewQuery = useTanStackQuery(installer.filePreviewOptions(source, file.entry.id));

  const preview = previewQuery.data ?? null;
  const installedQuery = useMiniApp(preview?.manifest.id);
  const installed = installedQuery.data ?? null;
  const { isAlreadyApplied, canOneTapUpdate } = evaluateMiniAppUpdateEligibility({
    installed,
    incomingVersion: preview?.manifest.version ?? '0.0.0',
    incomingRequiredPermissions: preview?.requiredPermissions ?? [],
    incomingNetworkHosts: preview?.networkHosts ?? [],
    incomingFileEntryId: file.kind === 'managed' ? file.entry.id : undefined,
  });
  const title = preview
    ? resolveLocalizedText(preview.manifest.name, locale) || preview.manifest.id
    : '';

  const handleOneTapUpdate = () => installed && installer.update(source, installed.id);
  const showPreview = () => {
    if (preview) void installer.inspect(source, { preview });
  };
  return (
    <>
      <FileViewerHeader file={file} />
      <PageContainer flex gutter="none" surface="background">
        {previewQuery.isPending ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Loading title={t('fileViewer.loading')} />
          </StateRegion>
        ) : !preview ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Error
              description={
                previewQuery.error instanceof Error
                  ? previewQuery.error.message
                  : t('miniApps.error.loadFailed')
              }
              primaryAction={{
                children: t('common.retry'),
                onPress: () => void previewQuery.refetch(),
              }}
              title={t('miniApps.error.loadFailed')}
            />
          </StateRegion>
        ) : (
          <ScrollPage gap="page">
            <Inline align="center" gap="item">
              <MiniAppIcon iconDataUrl={preview.iconDataUrl} name={title} variant="header" />
              <ContentStack gap="compact" size="remaining">
                <Inline align="center" gap="compact" wrap>
                  <Typography.Heading>{title}</Typography.Heading>
                  <Badge label={`v${preview.manifest.version}`} />
                  {isAlreadyApplied ? (
                    <Badge label={t('miniApps.install.upToDate')} tone="positive" />
                  ) : null}
                </Inline>
                <Typography.Caption format="code">{preview.manifest.id}</Typography.Caption>
                <Typography.Description>
                  {resolveLocalizedText(preview.manifest.description, locale)}
                </Typography.Description>
              </ContentStack>
            </Inline>

            {isAlreadyApplied && installed ? (
              <Inline gap="compact" wrap>
                <Button onPress={() => installer.openRunner(installed.id)} size="lg">
                  {t('miniApps.detail.open')}
                </Button>
                <Button onPress={showPreview} size="lg" variant="secondary">
                  {t('miniApps.install.inspect')}
                </Button>
              </Inline>
            ) : canOneTapUpdate ? (
              <Inline gap="compact" wrap>
                <Button
                  disabled={installing}
                  loading={installing}
                  onPress={() => void handleOneTapUpdate()}
                  size="lg"
                >
                  {t('miniApps.install.oneTapUpdate')}
                </Button>
                <Button disabled={installing} onPress={showPreview} size="lg" variant="secondary">
                  {t('miniApps.install.inspect')}
                </Button>
              </Inline>
            ) : (
              <Button onPress={showPreview} size="lg">
                {preview.existing
                  ? t('miniApps.install.reviewUpdate')
                  : t('miniApps.install.previewAndInstall')}
              </Button>
            )}

            <Section title={t('miniApps.permissions.requiredTitle')}>
              {preview.requiredPermissions.length === 0 ? (
                <Section.Item label={t('miniApps.permissions.none')} />
              ) : (
                preview.requiredPermissions.map((leaf) => (
                  <Section.Item
                    key={leaf}
                    description={leaf}
                    label={formatMiniAppPermissionLabel(leaf, t)}
                  />
                ))
              )}
            </Section>
          </ScrollPage>
        )}
      </PageContainer>

      <MiniAppInstallSheet {...installer.sheetProps} />
    </>
  );
}
