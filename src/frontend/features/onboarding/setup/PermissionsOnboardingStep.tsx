import CalendarIcon from '@cherrystudio/app-icons/icons/calendar';
import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import HeartIcon from '@cherrystudio/app-icons/icons/heart-pulse';
import ListTodoIcon from '@cherrystudio/app-icons/icons/list-checks';
import MapPinIcon from '@cherrystudio/app-icons/icons/map-pin';
import { Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import {
  getPermissionStatusKey,
  isPermissionSupported,
  type PermissionKind,
  permissionConfig,
  permissionKinds,
  useDevicePermissionAction,
} from '@/frontend/hooks/devicePermission';
import { useDevicePermissionStatuses } from '@/frontend/hooks/useDevicePermissionStatuses';
import type { PermissionStatuses } from '@/shared/contracts';

import { OnboardingButton, OnboardingPage } from '../components/OnboardingPage';
import type { OnboardingProgress } from './useOnboardingProgress';

const ICONS = {
  location: MapPinIcon,
  calendar: CalendarIcon,
  reminders: ListTodoIcon,
  health: HeartIcon,
  camera: CameraIcon,
} satisfies Record<PermissionKind, typeof CameraIcon>;
const SCOPES = permissionKinds.flatMap((kind) => permissionConfig[kind].scopes);

export function PermissionsOnboardingStep({ progress }: { progress: OnboardingProgress }) {
  const { t } = useTranslation();
  const { statuses, refresh } = useDevicePermissionStatuses(SCOPES);

  return (
    <OnboardingPage
      description={t('onboarding.permissions.description')}
      footer={
        <>
          <Typography.Caption align="center">
            {t('onboarding.permissions.optional')}
          </Typography.Caption>
          <OnboardingButton
            loading={progress.isSaving}
            onPress={() => void progress.advance('notifications')}
            testID="onboarding-permissions-continue"
          >
            {t('onboarding.continue')}
          </OnboardingButton>
        </>
      }
      onBack={progress.isSaving ? undefined : () => void progress.advance('privacy')}
      step={{ current: 2, total: 4, label: t('onboarding.preparation.step', { current: 2 }) }}
      testID="onboarding-permissions"
      title={t('onboarding.permissions.title')}
    >
      <ContentStack gap="item">
        {permissionKinds
          .filter((kind) => isPermissionSupported(kind, statuses))
          .map((kind) => (
            <PermissionOption
              disabled={progress.isSaving}
              key={kind}
              kind={kind}
              refresh={refresh}
              statuses={statuses}
            />
          ))}
      </ContentStack>
    </OnboardingPage>
  );
}

/** The onboarding owns the row; settings and onboarding use the same permission action. */
function PermissionOption({
  disabled,
  kind,
  refresh,
  statuses,
}: {
  disabled: boolean;
  kind: PermissionKind;
  refresh: () => Promise<void>;
  statuses: PermissionStatuses;
}) {
  const { t } = useTranslation();
  const { status, action, pending, handlePress } = useDevicePermissionAction({
    kind,
    statuses,
    refresh,
  });
  const Icon = ICONS[kind];
  const settled = status?.state === 'granted' || status?.state === 'requested';
  const label = t(`settings.permissions.type.${kind}`);
  const statusText = status
    ? t(getPermissionStatusKey(kind, status))
    : t('settings.permissions.checking');
  const actionLabel = action ? t(`settings.permissions.action.${action}`) : '';
  const blocked = disabled || pending || !action;
  const statusLabel = (
    <View className="min-w-0 shrink flex-row items-center justify-end gap-1">
      {settled && !pending ? <CheckIcon className="size-3.5 shrink-0 text-foreground" /> : null}
      <Typography.Caption align="right" fit="shrink">
        {pending ? t('onboarding.loading') : settled ? statusText : actionLabel || statusText}
      </Typography.Caption>
    </View>
  );

  return (
    <Section.Item
      accessibilityLabel={`${label}: ${statusText}, ${actionLabel}`}
      accessibilityState={{ disabled: blocked, busy: pending }}
      disabled={blocked}
      onPress={() => void handlePress()}
      testID={`onboarding-permission-${kind}`}
      density="comfortable"
      inset="none"
    >
      <Inline gap="group">
        <Icon className="size-5 shrink-0 text-foreground" />
        <ContentStack gap="tight" size="remaining">
          <Inline gap="item" justify="between">
            <Typography.Body emphasis="medium" fit="shrink">
              {label}
            </Typography.Body>
            {statusLabel}
          </Inline>
          <Typography.Description>{t(`onboarding.permissions.${kind}`)}</Typography.Description>
        </ContentStack>
      </Inline>
    </Section.Item>
  );
}
