import {
  Badge,
  BottomSheet,
  Button,
  Section,
  SheetContent,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  resolveLocalizedText,
  type MiniAppPermissionLeaf,
  type MiniAppPreview,
} from '@/shared/miniApp';

import { MiniAppIcon } from './MiniAppIcon';
import { formatMiniAppDisposition, formatMiniAppPermissionLabel } from './permissionLabels';

export type MiniAppInstallConfirmOptions = {
  reviewed: MiniAppPreview;
  grantedOptionalPermissions: MiniAppPermissionLeaf[];
  clearExistingData: boolean;
  openAfterInstall: boolean;
};

type MiniAppInstallSheetProps = {
  open: boolean;
  preview: MiniAppPreview | null;
  installing: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: (options: MiniAppInstallConfirmOptions) => void;
};

function initialOptionalPermissions(preview: MiniAppPreview): Set<MiniAppPermissionLeaf> {
  const existingSet = new Set(preview.existing?.grantedPermissions ?? []);
  const initial = new Set<MiniAppPermissionLeaf>();
  for (const perm of preview.optionalPermissions) {
    if (existingSet.has(perm)) {
      initial.add(perm);
    }
  }
  return initial;
}

export function MiniAppInstallSheet({
  open,
  preview,
  installing,
  error,
  onClose,
  onConfirm,
}: MiniAppInstallSheetProps) {
  const { t } = useTranslation();

  if (!preview) {
    return (
      <BottomSheet onClose={onClose} open={false} size="medium" title={t('miniApps.install.title')}>
        <SheetContent layout="sections">{null}</SheetContent>
      </BottomSheet>
    );
  }

  return (
    <MiniAppInstallSheetContent
      key={`${preview.manifest.id}@${preview.manifest.version}`}
      error={error}
      installing={installing}
      onClose={onClose}
      onConfirm={onConfirm}
      open={open}
      preview={preview}
    />
  );
}

function MiniAppInstallSheetContent({
  open,
  preview,
  installing,
  error,
  onClose,
  onConfirm,
}: Omit<MiniAppInstallSheetProps, 'preview'> & { preview: MiniAppPreview }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const [selectedOptional, setSelectedOptional] = useState<Set<MiniAppPermissionLeaf>>(() =>
    initialOptionalPermissions(preview),
  );
  const [clearExistingData, setClearExistingData] = useState(false);

  const appName = resolveLocalizedText(preview.manifest.name, locale) || preview.manifest.id;
  const appDescription = resolveLocalizedText(preview.manifest.description, locale);
  const actionLabel = formatMiniAppDisposition(preview.existing?.disposition, t);

  const toggleOptional = (leaf: MiniAppPermissionLeaf, enabled: boolean) => {
    setSelectedOptional((current) => {
      const next = new Set(current);
      if (enabled) next.add(leaf);
      else next.delete(leaf);
      return next;
    });
  };

  return (
    <BottomSheet
      bodyInset="none"
      closeAction={{ accessibilityLabel: t('common.close') }}
      footer={
        <SheetContent.Controls>
          <Button
            disabled={installing}
            loading={installing}
            onPress={() =>
              onConfirm({
                reviewed: preview,
                grantedOptionalPermissions: [...selectedOptional],
                clearExistingData,
                openAfterInstall: true,
              })
            }
            size="lg"
            testID="miniapp-install-open-button"
          >
            {t('miniApps.install.installAndOpen')}
          </Button>
          <Button
            disabled={installing}
            onPress={() =>
              onConfirm({
                reviewed: preview,
                grantedOptionalPermissions: [...selectedOptional],
                clearExistingData,
                openAfterInstall: false,
              })
            }
            variant="secondary"
            testID="miniapp-install-only-button"
          >
            {actionLabel}
          </Button>
        </SheetContent.Controls>
      }
      onClose={onClose}
      open={open}
      size="large"
      testID="miniapp-install-sheet"
      title={t('miniApps.install.title')}
    >
      <SheetContent layout="sections">
        <Inline align="center" gap="item">
          <MiniAppIcon iconDataUrl={preview.iconDataUrl} name={appName} variant="header" />
          <ContentStack gap="compact" size="remaining">
            <Inline align="center" gap="compact" wrap>
              <Typography.Heading>{appName}</Typography.Heading>
              <Badge label={`v${preview.manifest.version}`} />
              {preview.existing ? (
                <Badge
                  label={t('miniApps.install.installedVersion', {
                    version: preview.existing.version,
                  })}
                  tone={preview.existing.disposition === 'downgrade' ? 'warning' : 'positive'}
                />
              ) : null}
            </Inline>
            <Typography.Caption format="code">{preview.manifest.id}</Typography.Caption>
            {appDescription ? (
              <Typography.Description>{appDescription}</Typography.Description>
            ) : null}
          </ContentStack>
        </Inline>

        {error ? <SheetContent.Error>{error}</SheetContent.Error> : null}

        <Section title={t('miniApps.permissions.requiredTitle')}>
          {preview.requiredPermissions.length === 0 ? (
            <Section.Item label={t('miniApps.permissions.none')} />
          ) : (
            preview.requiredPermissions.map((leaf) => (
              <Section.Item
                key={leaf}
                description={leaf}
                label={formatMiniAppPermissionLabel(leaf, t)}
                trailing={<Badge label={t('miniApps.permissions.requiredBadge')} />}
              />
            ))
          )}
        </Section>

        {preview.optionalPermissions.length > 0 ? (
          <Section title={t('miniApps.permissions.optionalTitle')}>
            {preview.optionalPermissions.map((leaf) => (
              <Section.SwitchItem
                key={leaf}
                description={leaf}
                label={formatMiniAppPermissionLabel(leaf, t)}
                onValueChange={(value) => toggleOptional(leaf, value)}
                value={selectedOptional.has(leaf)}
              />
            ))}
          </Section>
        ) : null}

        {preview.networkHosts.length > 0 ? (
          <Section title={t('miniApps.permissions.networkHostsTitle')}>
            {preview.networkHosts.map((host) => (
              <Section.Item key={host} label={host} />
            ))}
          </Section>
        ) : null}

        {preview.existing ? (
          <Section title={t('miniApps.install.existingDataTitle')}>
            <Section.SwitchItem
              description={t('miniApps.install.clearExistingDataDescription')}
              label={t('miniApps.install.clearExistingData')}
              onValueChange={setClearExistingData}
              value={clearExistingData}
            />
          </Section>
        ) : null}
      </SheetContent>
    </BottomSheet>
  );
}
