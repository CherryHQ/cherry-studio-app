import { Badge, Button, MessagePart, Typography, useToast } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';

import {
  useNavigationShellActions,
  useNavigationShellLayout,
} from '@/frontend/appShell/navigationShell/state';
import { useBackendModule } from '@/frontend/data';
import { useMiniApp, useMiniAppInstaller } from '@/frontend/hooks/miniApps';
import { useI18n } from '@/frontend/i18n';
import { toMiniAppDockTabId } from '@/shared/data/preference/preferenceSchema';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import {
  evaluateMiniAppUpdateEligibility,
  expandPermissions,
  isPermissionToken,
  resolveLocalizedText,
  type MiniAppLocalizedText,
} from '@/shared/miniApp';

import { MiniAppIcon } from '../MiniAppIcon';
import { MiniAppInstallSheet } from '../MiniAppInstallSheet';

export type MiniAppPackToolPartInput = {
  state: string;
  output?: unknown;
  errorText?: string;
};

type PackedMiniAppOutput = {
  fileEntryId: string;
  filename: string;
  size: number;
  iconDataUrl: string | null;
  manifest: {
    id: string;
    name: MiniAppLocalizedText;
    description: MiniAppLocalizedText;
    version: string;
    permissions: string[];
    network: string[];
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseLocalizedOutputText(value: unknown): MiniAppLocalizedText | null {
  if (typeof value === 'string') return value;
  if (!isRecord(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, text] of Object.entries(value)) {
    if (typeof text === 'string' && text.trim()) {
      out[key] = text;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function parsePackedOutput(output: unknown): PackedMiniAppOutput | null {
  if (!isRecord(output) || output.status !== 'packed') return null;
  if (typeof output.fileEntryId !== 'string' || typeof output.filename !== 'string') return null;
  if (!isRecord(output.manifest)) return null;
  const manifest = output.manifest;
  const parsedName = parseLocalizedOutputText(manifest.name);
  if (
    typeof manifest.id !== 'string' ||
    parsedName === null ||
    typeof manifest.version !== 'string'
  ) {
    return null;
  }
  return {
    fileEntryId: output.fileEntryId,
    filename: output.filename,
    size: typeof output.size === 'number' ? output.size : 0,
    iconDataUrl: typeof output.iconDataUrl === 'string' ? output.iconDataUrl : null,
    manifest: {
      id: manifest.id,
      name: parsedName,
      description: parseLocalizedOutputText(manifest.description) ?? '',
      version: manifest.version,
      permissions: Array.isArray(manifest.permissions)
        ? manifest.permissions.filter((p): p is string => typeof p === 'string')
        : [],
      network: Array.isArray(manifest.network)
        ? manifest.network.filter((h): h is string => typeof h === 'string')
        : [],
    },
  };
}

export function MiniAppPackToolPart({ part }: { part: MiniAppPackToolPartInput }) {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const fileModule = useBackendModule('file');
  const installer = useMiniAppInstaller(t);
  const { pinnedTabs } = useNavigationShellLayout();
  const { pinTabToDock, unpinTabFromDock } = useNavigationShellActions();

  const { loadingPreview: loading, installing } = installer;
  const isRunning = part.state === 'input-streaming' || part.state === 'input-available';
  const packed = part.state === 'output-available' ? parsePackedOutput(part.output) : null;
  const installedQuery = useMiniApp(packed?.manifest.id);
  const installed = installedQuery.data ?? null;
  const dockTabId = packed ? toMiniAppDockTabId(packed.manifest.id) : null;
  const isPinnedToDock = dockTabId ? pinnedTabs.includes(dockTabId) : false;
  const { isAlreadyApplied, canOneTapUpdate } = evaluateMiniAppUpdateEligibility({
    installed,
    incomingVersion: packed?.manifest.version ?? '0.0.0',
    incomingRequiredPermissions: packed
      ? expandPermissions(packed.manifest.permissions.filter(isPermissionToken))
      : [],
    incomingNetworkHosts: packed?.manifest.network ?? [],
    incomingFileEntryId: packed?.fileEntryId,
  });
  const errorMessage =
    part.errorText ??
    (isRecord(part.output) &&
    part.output.status === 'error' &&
    typeof part.output.message === 'string'
      ? part.output.message
      : null);

  const resolvePackage = async () => {
    if (!packed) return null;
    const parsed = FileEntryIdSchema.safeParse(packed.fileEntryId);
    if (!parsed.success) return null;
    const uri = await fileModule.getUri(parsed.data);
    if (!uri) {
      toast.show({ label: t('filePreview.unavailable'), variant: 'danger' });
      return null;
    }
    return {
      kind: 'file',
      uri,
      filename: packed.filename,
      fileEntryId: packed.fileEntryId,
    } as const;
  };
  const openInstallPreview = () => installer.inspect(resolvePackage);
  const handleOneTapUpdate = () => installed && installer.update(resolvePackage, installed.id);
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

  const appName = packed
    ? resolveLocalizedText(packed.manifest.name, locale) || packed.manifest.id
    : '';
  const appDescription = packed ? resolveLocalizedText(packed.manifest.description, locale) : '';

  return (
    <>
      <MessagePart.Tool
        state="complete"
        statusText={t('miniApps.tool.packed')}
        testID="miniapp-pack-tool-part"
        title={t('miniApps.tool.pack')}
      >
        <ContentStack gap="compact">
          <Inline align="center" gap="item">
            <MiniAppIcon
              iconDataUrl={packed.iconDataUrl ?? installed?.iconDataUrl}
              name={appName}
              variant="row"
            />
            <ContentStack gap="compact" size="remaining">
              <Inline align="center" gap="compact" wrap>
                <Typography.Body emphasis="strong">{appName}</Typography.Body>
                <Badge label={`v${packed.manifest.version}`} />
                {isAlreadyApplied ? (
                  <Badge label={t('miniApps.install.upToDate')} tone="positive" />
                ) : null}
              </Inline>
              {appDescription ? (
                <Typography.Description>{appDescription}</Typography.Description>
              ) : null}
            </ContentStack>
          </Inline>
          <Inline gap="compact" wrap>
            {!installed ? (
              <Button
                disabled={loading}
                loading={loading}
                onPress={() => void openInstallPreview()}
                size="sm"
                testID="miniapp-pack-install-button"
              >
                {t('miniApps.install.previewAndInstall')}
              </Button>
            ) : isAlreadyApplied ? (
              <>
                <Button
                  onPress={() => installer.openRunner(installed.id, isPinnedToDock)}
                  size="sm"
                >
                  {t('miniApps.detail.open')}
                </Button>
                {dockTabId ? (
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
                ) : null}
                <Button
                  disabled={loading}
                  loading={loading}
                  onPress={() => void openInstallPreview()}
                  size="sm"
                  testID="miniapp-pack-install-button"
                  variant="secondary"
                >
                  {t('miniApps.install.inspect')}
                </Button>
              </>
            ) : canOneTapUpdate ? (
              <>
                <Button
                  disabled={installing || loading}
                  loading={installing}
                  onPress={() => void handleOneTapUpdate()}
                  size="sm"
                  testID="miniapp-pack-one-tap-update-button"
                >
                  {t('miniApps.install.oneTapUpdate')}
                </Button>
                <Button
                  disabled={loading || installing}
                  loading={loading}
                  onPress={() => void openInstallPreview()}
                  size="sm"
                  testID="miniapp-pack-install-button"
                  variant="secondary"
                >
                  {t('miniApps.install.inspect')}
                </Button>
                <Button
                  onPress={() => installer.openRunner(installed.id, isPinnedToDock)}
                  size="sm"
                  variant="secondary"
                >
                  {t('miniApps.detail.open')}
                </Button>
                {dockTabId ? (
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
                ) : null}
              </>
            ) : (
              <>
                <Button
                  disabled={loading}
                  loading={loading}
                  onPress={() => void openInstallPreview()}
                  size="sm"
                  testID="miniapp-pack-install-button"
                >
                  {t('miniApps.install.reviewUpdate')}
                </Button>
                <Button
                  onPress={() => installer.openRunner(installed.id, isPinnedToDock)}
                  size="sm"
                  variant="secondary"
                >
                  {t('miniApps.detail.open')}
                </Button>
                {dockTabId ? (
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
                ) : null}
              </>
            )}
          </Inline>
        </ContentStack>
      </MessagePart.Tool>
      <MiniAppInstallSheet {...installer.sheetProps} />
    </>
  );
}
