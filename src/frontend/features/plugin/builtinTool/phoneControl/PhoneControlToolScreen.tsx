import {
  ActivityDot,
  Badge,
  Button,
  Section,
  Surface,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import { ModelAvatar } from '@/frontend/components/Avatar';
import {
  getNextModelSelection,
  ModelPickerDrawer,
  type ModelPickerModelItem,
  useModelPickerData,
} from '@/frontend/components/ModelPicker';
import { matchesModelPickerBadges } from '@/frontend/components/ModelPicker/badges';
import { usePreference } from '@/frontend/data';
import { usePhoneControl } from '@/frontend/hooks/phoneControl';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { isHelperConnected } from '@/shared/contracts/phoneControl';

import { isPhoneControlAvailable } from '../../../../../../modules/phone-control';
import { BUILTIN_TOOLS } from '../builtinTools';
import { BuiltinToolPage } from '../components/BuiltinToolPage';
import { PhoneControlAdvancedSettings } from './PhoneControlAdvancedSettings';
import { PhoneControlAppAccess } from './PhoneControlAppAccess';
import { PhoneControlCheckItem } from './PhoneControlDiagnostics';
import { PhoneControlPairingSheet } from './PhoneControlPairingSheet';
import { getPhoneControlReadiness, PHONE_CONTROL_READINESS_KEYS } from './phoneControlReadiness';
import { usePhoneControlSelfCheck } from './usePhoneControlSelfCheck';

const READINESS_DESCRIPTIONS = {
  off: 'phoneControl.readiness.offDescription',
  setup: 'phoneControl.readiness.setupDescription',
  foreground: 'phoneControl.readiness.foregroundDescription',
  background: 'phoneControl.readiness.backgroundDescription',
} as const;

function ModeLabel({ label, status }: { label: string; status?: string }) {
  return (
    <Inline gap="compact" justify="between" wrap>
      <Typography.Body emphasis="medium" fit="shrink">
        {label}
      </Typography.Body>
      {status ? <Badge label={status} truncate /> : null}
    </Inline>
  );
}

function isVisionModel({ model }: ModelPickerModelItem) {
  return matchesModelPickerBadges(model, ['vision']);
}

export function PhoneControlToolScreen() {
  return isPhoneControlAvailable() ? <PhoneControlSettings /> : <Redirect href="/tools" />;
}

function PhoneControlSettings() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const phone = usePhoneControl();
  const router = useRouter();
  const { pairing } = useLocalSearchParams<{ pairing?: string }>();
  const openProviderSetup = useOpenProviderSetup(BUILTIN_TOOLS.phoneControl.pathname);
  const [enabled, setEnabled] = usePreference('feature.phone_control.enabled');
  const [mode, setMode] = usePreference('feature.phone_control.mode');
  const isBackground = mode === 'virtual_display';
  const check = usePhoneControlSelfCheck(
    phone.runSelfCheck,
    enabled && isBackground ? phone.reconnectHelper : undefined,
  );
  const [visionModelId, setVisionModelId] = usePreference('feature.phone_control.vision_model_id');
  const [confirmSensitive, setConfirmSensitive] = usePreference(
    'feature.phone_control.confirm_sensitive_actions',
  );
  const [screenAwake, setScreenAwake] = usePreference('feature.phone_control.keep_screen_awake');
  const [companion, setCompanion] = usePreference('feature.phone_control.companion_enabled');
  const [floatingCapsule, setFloatingCapsule] = usePreference(
    'feature.phone_control.floating_capsule_enabled',
  );
  const [picker, setPicker] = useState<'guided' | 'manual' | 'model' | null>(null);
  const { isRunning: isSaving, run: save } = useAsyncAction();
  const { getModelItem } = useModelPickerData({ modelType: 'all' });
  const model = getModelItem(visionModelId);
  const selfCheck = phone.state.lastSelfCheck;
  const supportsBackground =
    (selfCheck?.androidApiLevel ?? Number(Platform.Version)) >= 31 &&
    selfCheck?.canCreateVirtualDisplay !== false;
  const readiness = getPhoneControlReadiness(enabled, mode, floatingCapsule, selfCheck);
  const connected = isHelperConnected(selfCheck);
  const foregroundLabel = t('phoneControl.mode.foreground.label');
  const backgroundLabel = t('phoneControl.mode.virtualDisplay.label');
  const modelLabel = t('phoneControl.visionModel.title');
  const followChatLabel = t('phoneControl.visionModel.followChat');
  const retryPairing = pairing === 'retry';
  const closePicker = () => {
    if (retryPairing) router.setParams({ pairing: undefined });
    setPicker(null);
  };

  const savePreference = async (update: () => Promise<void>) => {
    const outcome = await save(update);
    if (outcome.status === 'failed') {
      toast.show({ label: t('phoneControl.settings.saveFailed'), variant: 'danger' });
    }
  };
  const openSettings = (open: () => Promise<boolean>) => {
    void open()
      .catch(() => false)
      .then((opened) => {
        if (!opened) {
          toast.show({ label: t('phoneControl.setup.openSettingsFailed'), variant: 'danger' });
        }
      });
  };
  const repairAccessibility = async () => {
    const repaired = await phone.repairAccessibility?.().catch(() => false);
    check.refresh();
    if (!repaired) {
      openSettings(phone.openAccessibilitySettings);
    }
  };
  const accessibilityZombie = selfCheck?.accessibilityStatus === 'enabled_not_running';
  let nextStep: { label: string; onPress(): void } | undefined;
  if (readiness === 'setup') {
    if (!selfCheck?.platformSupported) {
      nextStep = { label: t('phoneControl.selfCheck.recheck'), onPress: check.refresh };
    } else if (isBackground && !supportsBackground) {
      nextStep = {
        label: t('phoneControl.mode.useForeground'),
        onPress: () => void savePreference(() => setMode('foreground_accessibility')),
      };
    } else if (accessibilityZombie) {
      nextStep = {
        label: t('phoneControl.setup.accessibility.repair', 'Repair Accessibility service'),
        onPress: () => void repairAccessibility(),
      };
    } else if (!selfCheck.accessibilityEnabled) {
      nextStep = {
        label: t('phoneControl.setup.accessibility.open'),
        onPress: () => openSettings(phone.openAccessibilitySettings),
      };
    } else if (isBackground && !connected) {
      nextStep = { label: t('phoneControl.guided.setUp'), onPress: () => setPicker('guided') };
    } else if (floatingCapsule && !selfCheck.overlayPermissionGranted) {
      nextStep = {
        label: t('phoneControl.setup.capsule.open'),
        onPress: () => openSettings(phone.openOverlaySettings),
      };
    } else {
      nextStep = { label: t('phoneControl.selfCheck.recheck'), onPress: check.refresh };
    }
  }
  const backgroundDescription = t(
    supportsBackground
      ? 'phoneControl.mode.virtualDisplay.description'
      : 'phoneControl.setup.background.unavailable',
  );
  const foregroundDescription = t('phoneControl.mode.foreground.description');
  const backgroundStatus = !supportsBackground
    ? undefined
    : selfCheck == null
      ? t('phoneControl.selfCheck.unchecked')
      : t(connected ? 'phoneControl.helper.connected' : 'phoneControl.mode.needsPairing');
  const foregroundStatus =
    !isBackground && selfCheck?.accessibilityEnabled === false
      ? t('phoneControl.mode.needsPermission')
      : undefined;
  const statusTitle = t(PHONE_CONTROL_READINESS_KEYS[readiness]);
  const statusDescription = t(
    isBackground && supportsBackground && readiness === 'setup'
      ? READINESS_DESCRIPTIONS.background
      : READINESS_DESCRIPTIONS[readiness],
  );

  return (
    <>
      <BuiltinToolPage toolId="phoneControl">
        <Surface shape="card">
          <Section.Fields>
            <ContentStack gap="tight">
              <Section.SwitchItem
                accessibilityLabel={t('phoneControl.settings.enabled')}
                accessibilityHint={statusDescription}
                accessibilityValue={{ text: statusTitle }}
                density="comfortable"
                inset="none"
                description={statusDescription}
                disabled={isSaving}
                label={
                  <Inline gap="compact">
                    <ActivityDot
                      tone={
                        readiness === 'off'
                          ? 'muted'
                          : readiness === 'setup'
                            ? 'warning'
                            : 'primary'
                      }
                    />
                    <Typography.SubsectionTitle fit="compress">
                      {statusTitle}
                    </Typography.SubsectionTitle>
                  </Inline>
                }
                onValueChange={(value) =>
                  void savePreference(async () => {
                    await setEnabled(value);
                    await phone.setBootRestoreEnabled?.(value);
                  })
                }
                testID="phone-control-enable"
                value={enabled}
              />
              {nextStep ? (
                <Button
                  disabled={isSaving || (!selfCheck && check.isChecking)}
                  onPress={nextStep.onPress}
                >
                  <Button.Label>{nextStep.label}</Button.Label>
                </Button>
              ) : null}
            </ContentStack>
          </Section.Fields>
        </Surface>
        <Section title={t('phoneControl.mode.title')}>
          <Section.RadioItem
            accessibilityHint={backgroundDescription}
            accessibilityLabel={backgroundLabel}
            accessibilityValue={backgroundStatus ? { text: backgroundStatus } : undefined}
            description={backgroundDescription}
            disabled={isSaving || !supportsBackground}
            label={<ModeLabel label={backgroundLabel} status={backgroundStatus} />}
            onPress={() => void savePreference(() => setMode('virtual_display'))}
            selected={isBackground}
          />
          <Section.RadioItem
            accessibilityHint={foregroundDescription}
            accessibilityLabel={foregroundLabel}
            accessibilityValue={foregroundStatus ? { text: foregroundStatus } : undefined}
            description={foregroundDescription}
            disabled={isSaving}
            label={<ModeLabel label={foregroundLabel} status={foregroundStatus} />}
            onPress={() => {
              if (isBackground) void savePreference(() => setMode('foreground_accessibility'));
              else if (selfCheck?.accessibilityEnabled === false)
                openSettings(phone.openAccessibilitySettings);
            }}
            selected={!isBackground}
          />
          <PhoneControlCheckItem
            check={check}
            accessibilityHint={t(
              accessibilityZombie
                ? 'phoneControl.setup.accessibility.repairDescription'
                : 'phoneControl.setup.accessibility.description',
            )}
            description={
              accessibilityZombie
                ? t('phoneControl.setup.accessibility.repairDescription')
                : undefined
            }
            label={t('phoneControl.selfCheck.accessibility')}
            onPress={() =>
              accessibilityZombie
                ? void repairAccessibility()
                : openSettings(phone.openAccessibilitySettings)
            }
            ready={selfCheck?.accessibilityEnabled}
            testID="phone-control-open-accessibility"
          />
          {selfCheck?.supportsRestrictedSettingsUnlock && !selfCheck.accessibilityEnabled ? (
            <Section.Item
              description={t('phoneControl.setup.accessibility.restrictedSettings')}
              label={t('phoneControl.setup.accessibility.openAppInfo')}
              onPress={() => openSettings(phone.openAppDetailsSettings)}
              testID="phone-control-open-app-details"
            />
          ) : null}
          {isBackground && supportsBackground && !connected ? (
            <Section.Item
              label={t('phoneControl.guided.title')}
              onPress={() => setPicker('guided')}
            />
          ) : null}
        </Section>
        <Section title={t('phoneControl.settings.modelAndSafety')}>
          <Section.SelectItem
            disabled={isSaving}
            label={modelLabel}
            onPress={() => setPicker('model')}
            value={
              model?.model.name ??
              (visionModelId ? t('phoneControl.visionModel.unavailable') : followChatLabel)
            }
            valueLeading={
              model ? <ModelAvatar model={model.model} provider={model.provider} /> : undefined
            }
          />
          {visionModelId ? (
            <Section.Item
              disabled={isSaving}
              label={followChatLabel}
              onPress={() => void savePreference(() => setVisionModelId(null))}
            />
          ) : null}
          <Section.SwitchItem
            disabled={isSaving}
            description={t('phoneControl.settings.confirmExternalActionsDescription')}
            label={t('phoneControl.settings.confirmExternalActions')}
            onValueChange={(value) => void savePreference(() => setConfirmSensitive(value))}
            value={confirmSensitive}
          />
          <Section.SwitchItem
            disabled={isSaving}
            label={t('phoneControl.settings.floatingCapsule')}
            onValueChange={(value) => void savePreference(() => setFloatingCapsule(value))}
            value={floatingCapsule}
          />
          <Section.SwitchItem
            disabled={isSaving || !enabled || !floatingCapsule}
            label={t('phoneControl.settings.voiceCompanion')}
            description={t('phoneControl.settings.voiceCompanionDescription')}
            onValueChange={(value) => void savePreference(() => setCompanion(value))}
            value={companion}
          />
          <PhoneControlAppAccess listInstalledApps={phone.listInstalledApps} />
        </Section>
        <PhoneControlAdvancedSettings
          diagnostic={check}
          onManualPairing={() => setPicker('manual')}
          onScreenAwakeChange={(value) => void savePreference(() => setScreenAwake(value))}
          openSettings={openSettings}
          phone={phone}
          saving={isSaving}
          screenAwake={screenAwake}
        />
      </BuiltinToolPage>
      {retryPairing || picker === 'guided' || picker === 'manual' ? (
        <PhoneControlPairingSheet
          initialManual={picker === 'manual'}
          onClosed={closePicker}
          state={phone.state}
          refresh={check.refresh}
        />
      ) : null}
      {picker === 'model' ? (
        <ModelPickerDrawer
          emptyText={t('phoneControl.visionModel.empty')}
          isModelVisible={isVisionModel}
          modelType="all"
          onAddProvider={() => {
            closePicker();
            openProviderSetup();
          }}
          onClose={closePicker}
          onSelect={(item) => {
            closePicker();
            void savePreference(() =>
              setVisionModelId(getNextModelSelection(visionModelId, item.modelId)),
            );
          }}
          open
          selectedModelId={visionModelId}
          title={modelLabel}
        />
      ) : null}
    </>
  );
}
