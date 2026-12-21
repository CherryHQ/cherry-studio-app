import { Badge, Button, MessagePart, Typography, useToast } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  useNavigationShellActions,
  useNavigationShellLayout,
} from '@/frontend/appShell/navigationShell/state';
import { useBackendModule } from '@/frontend/data';
import { useMiniApp } from '@/frontend/hooks/miniApps';
import { toMiniAppDockTabId } from '@/shared/data/preference/preferenceSchema';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import type { MiniAppPreview } from '@/shared/miniApp';

import { MiniAppInstallSheet, type MiniAppInstallConfirmOptions } from './MiniAppInstallSheet';

export type MiniAppPackToolPartInput = {
  state: string;
  output?: unknown;
  errorText?: string;
};

type PackedMiniAppOutput = {
  fileEntryId: string;
  filename: string;
  size: number;
  manifest: {
    id: string;
    name: string;
    description: string;
    version: string;
    permissions: string[];
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePackedOutput(output: unknown): PackedMiniAppOutput | null {
  if (!isRecord(output) || output.status !== 'packed') return null;
  if (typeof output.fileEntryId !== 'string' || typeof output.filename !== 'string') return null;
  if (!isRecord(output.manifest)) return null;
  const manifest = output.manifest;
  if (
    typeof manifest.id !== 'string' ||
    typeof manifest.name !== 'string' ||
    typeof manifest.version !== 'string'
  ) {
    return null;
  }
  return {
    fileEntryId: output.fileEntryId,
    filename: output.filename,
    size: typeof output.size === 'number' ? output.size : 0,
    manifest: {
      id: manifest.id,
      name: manifest.name,
      description: typeof manifest.description === 'string' ? manifest.description : '',
      version: manifest.version,
      permissions: Array.isArray(manifest.permissions)
        ? manifest.permissions.filter((p): p is string => typeof p === 'string')
        : [],
    },
  };
}

export function MiniAppPackToolPart({ part }: { part: MiniAppPackToolPartInput }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const fileModule = useBackendModule('file');
  const miniApps = useBackendModule('miniApps');
  const { pinnedTabs } = useNavigationShellLayout();
  const { pinTabToDock, unpinTabFromDock } = useNavigationShellActions();

  const [preview, setPreview] = useState<MiniAppPreview | null>(null);
  const [resolvedUri, setResolvedUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  const isRunning = part.state === 'input-streaming' || part.state === 'input-available';
  const packed = part.state === 'output-available' ? parsePackedOutput(part.output) : null;
  const installedQuery = useMiniApp(packed?.manifest.id);
  const installed = installedQuery.data ?? null;
  const dockTabId = packed ? toMiniAppDockTabId(packed.manifest.id) : null;
  const isPinnedToDock = dockTabId ? pinnedTabs.includes(dockTabId) : false;
  const errorMessage =
    part.errorText ??
    (isRecord(part.output) &&
    part.output.status === 'error' &&
    typeof part.output.message === 'string'
      ? part.output.message
      : null);

  const openInstallPreview = async () => {
    if (!packed) return;
    const parsedId = FileEntryIdSchema.safeParse(packed.fileEntryId);
    if (!parsedId.success) return;
    setLoading(true);
    setInstallError(null);
    try {
      const uri = await fileModule.getUri(parsedId.data);
      if (!uri) {
        toast.show({ label: t('filePreview.unavailable'), variant: 'danger' });
        return;
      }
      const nextPreview = await miniApps.previewFromFile({ uri, filename: packed.filename });
      setResolvedUri(uri);
      setPreview(nextPreview);
    } catch (error) {
      toast.show({
        label: error instanceof Error ? error.message : t('miniApps.error.loadFailed'),
        variant: 'danger',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmInstall = async (options: MiniAppInstallConfirmOptions) => {
    if (!packed || !resolvedUri) return;
    setInstalling(true);
    setInstallError(null);
    try {
      const installed = await miniApps.installFromFile(
        { uri: resolvedUri, filename: packed.filename, fileEntryId: packed.fileEntryId },
        {
          grantedOptionalPermissions: options.grantedOptionalPermissions,
          clearExistingData: options.clearExistingData,
        },
      );
      setPreview(null);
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

  if (isRunning) {
    return (
      <MessagePart.Tool
        state="running"
        statusText={t('miniApps.tool.packing')}
        testID="miniapp-pack-tool-part"
        title={t('miniApps.tool.pack')}
      >
        {null}
      </MessagePart.Tool>
    );
  }

  if (errorMessage) {
    return (
      <MessagePart.Tool
        state="complete"
        statusText={t('chat.tool.callError')}
        statusTone="danger"
        testID="miniapp-pack-tool-part"
        title={t('miniApps.tool.pack')}
      >
        <Typography.Description tone="error">{errorMessage}</Typography.Description>
      </MessagePart.Tool>
    );
  }

  if (!packed) {
    return (
      <MessagePart.Tool
        state="complete"
        statusText={t('miniApps.tool.packed')}
        testID="miniapp-pack-tool-part"
        title={t('miniApps.tool.pack')}
      >
        {null}
      </MessagePart.Tool>
    );
  }

  return (
    <>
      <MessagePart.Tool
        state="complete"
        statusText={t('miniApps.tool.packed')}
        testID="miniapp-pack-tool-part"
        title={t('miniApps.tool.pack')}
      >
        <ContentStack gap="compact">
          <Inline align="center" gap="compact" wrap>
            <Typography.Body emphasis="strong">{packed.manifest.name}</Typography.Body>
            <Badge label={`v${packed.manifest.version}`} />
          </Inline>
          {packed.manifest.description ? (
            <Typography.Description>{packed.manifest.description}</Typography.Description>
          ) : null}
          <Inline gap="compact" wrap>
            <Button
              disabled={loading}
              loading={loading}
              onPress={() => void openInstallPreview()}
              size="sm"
              testID="miniapp-pack-install-button"
            >
              {t('miniApps.install.previewAndInstall')}
            </Button>
            {installed && dockTabId ? (
              <>
                <Button
                  onPress={() =>
                    router.push(
                      isPinnedToDock
                        ? {
                            pathname: '/mini-apps/pinned/[appId]',
                            params: { appId: installed.id },
                          }
                        : { pathname: '/mini-apps/[appId]', params: { appId: installed.id } },
                    )
                  }
                  size="sm"
                  variant="secondary"
                >
                  {t('miniApps.detail.open')}
                </Button>
                <Button
                  onPress={() =>
                    isPinnedToDock ? unpinTabFromDock(dockTabId) : pinTabToDock(dockTabId)
                  }
                  size="sm"
                  variant="secondary"
                >
                  {isPinnedToDock
                    ? t('miniApps.detail.unpinFromDock')
                    : t('miniApps.detail.pinToDock')}
                </Button>
              </>
            ) : null}
          </Inline>
        </ContentStack>
      </MessagePart.Tool>
      <MiniAppInstallSheet
        error={installError}
        installing={installing}
        onClose={() => setPreview(null)}
        onConfirm={(opts) => void handleConfirmInstall(opts)}
        open={preview !== null}
        preview={preview}
      />
    </>
  );
}
