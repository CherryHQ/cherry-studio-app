import {
  Badge,
  Button,
  ContentState,
  Section,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import {
  ContentStack,
  Inline,
  PageContainer,
  ScrollPage,
  StateRegion,
} from '@cherrystudio/ui/layout';
import { useQuery as useTanStackQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  formatMiniAppPermissionLabel,
  MiniAppInstallSheet,
  type MiniAppInstallConfirmOptions,
} from '@/frontend/components/MiniApp';
import { useBackendModule } from '@/frontend/data';
import { resolveLocalizedText } from '@/shared/miniApp';

import type { FileViewerSource } from '../fileViewerSource';
import { FileViewerHeader } from './FileViewerHeader';

export function FileMiniAppViewer({ file }: { file: FileViewerSource }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const router = useRouter();
  const { toast } = useToast();
  const miniApps = useBackendModule('miniApps');

  const [sheetOpen, setSheetOpen] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  const previewQuery = useTanStackQuery({
    queryKey: ['mini-apps', 'file-preview', file.entry.id, file.uri],
    queryFn: () => miniApps.previewFromFile({ uri: file.uri, filename: file.entry.filename }),
    networkMode: 'always',
    retry: false,
  });

  const preview = previewQuery.data ?? null;

  const handleConfirm = async (options: MiniAppInstallConfirmOptions) => {
    setInstalling(true);
    setInstallError(null);
    try {
      const installed = await miniApps.installFromFile(
        {
          uri: file.uri,
          filename: file.entry.filename,
          fileEntryId: file.kind === 'managed' ? file.entry.id : undefined,
        },
        {
          grantedOptionalPermissions: options.grantedOptionalPermissions,
          clearExistingData: options.clearExistingData,
        },
      );
      setSheetOpen(false);
      toast.show({ label: t('miniApps.install.success'), variant: 'success' });
      if (options.openAfterInstall) {
        router.push({ pathname: '/mini-apps/[appId]', params: { appId: installed.id } });
      }
    } catch (error) {
      setInstallError(error instanceof Error ? error.message : t('miniApps.error.installFailed'));
    } finally {
      setInstalling(false);
    }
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
            <ContentStack gap="compact">
              <Inline align="center" gap="compact" wrap>
                <Typography.Heading>
                  {resolveLocalizedText(preview.manifest.name, locale) || preview.manifest.id}
                </Typography.Heading>
                <Badge label={`v${preview.manifest.version}`} />
              </Inline>
              <Typography.Caption format="code">{preview.manifest.id}</Typography.Caption>
              <Typography.Description>
                {resolveLocalizedText(preview.manifest.description, locale)}
              </Typography.Description>
            </ContentStack>

            <Button onPress={() => setSheetOpen(true)} size="lg">
              {t('miniApps.install.previewAndInstall')}
            </Button>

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

      <MiniAppInstallSheet
        error={installError}
        installing={installing}
        onClose={() => setSheetOpen(false)}
        onConfirm={(opts) => void handleConfirm(opts)}
        open={sheetOpen && preview !== null}
        preview={preview}
      />
    </>
  );
}
