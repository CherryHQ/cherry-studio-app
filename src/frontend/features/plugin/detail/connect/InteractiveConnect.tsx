import { Button, ContentState, useAlert, Typography } from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { RouteHeader } from '@/frontend/appShell/header';
import type { PluginCatalogEntry, PluginInteractiveMethod } from '@/shared/data/types/plugin';

import { PluginIdentity } from '../../components/PluginIdentity';
import { PluginPage } from '../../components/PluginPage';
import { CredentialFields, hasEveryField } from './CredentialFields';
import { useInteractiveConnect } from './useInteractiveConnect';

export function InteractiveConnect({
  entry,
  method,
  children,
}: {
  entry: PluginCatalogEntry;
  method: PluginInteractiveMethod;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const router = useRouter();
  const {
    state,
    progress,
    isBusy,
    error,
    diagnostic,
    existingApplication,
    setExistingApplication,
    begin,
    submitExistingApplication,
    openConfirmation,
    check,
    cancel,
    resetApplication,
    confirm,
  } = useInteractiveConnect(entry, method);
  const name = t(`plugins.catalog.${entry.id}.name`);
  const textKey = `plugins.catalog.${entry.id}.authMethods.${method.id}`;
  const applicationFields = method.applicationFields;
  const waiting = state?.status === 'waiting' || state?.status === 'callback' ? state : null;
  const review = state?.status === 'review' ? state : null;
  const finalStatus =
    state?.status === 'expired' ||
    state?.status === 'denied' ||
    state?.status === 'unsupported-account'
      ? state.status
      : null;
  const isEditingApplication = !!existingApplication && !!applicationFields;
  const progressTitle =
    progress === 'connected'
      ? t('plugins.connectSuccess', { name })
      : progress === 'loading'
        ? t('plugins.loading')
        : progress
          ? t(`plugins.authorization.${progress}`)
          : '';

  let primaryAction: { label: string; onPress?: () => void; disabled?: boolean; testID?: string };
  if (progress) {
    primaryAction = { label: progressTitle, disabled: true };
  } else if (isEditingApplication) {
    primaryAction = {
      label: t('plugins.authorization.useExistingSubmit'),
      onPress: () => void submitExistingApplication(),
      disabled: !hasEveryField(applicationFields!, existingApplication!.fields),
      testID: 'plugin-use-existing-submit',
    };
  } else if (error || finalStatus) {
    primaryAction = {
      label: t('plugins.authorization.reauthorize'),
      onPress: () => void begin(true),
      testID: 'plugin-reauthorize',
    };
  } else if (review) {
    primaryAction = review.requiresDisconnect
      ? {
          label: t('plugins.authorization.manageConnection'),
          onPress: () =>
            router.dismissTo({ pathname: '/plugins/[pluginId]', params: { pluginId: entry.id } }),
        }
      : {
          label: t('plugins.authorization.confirmConnection'),
          onPress: () => void confirm(),
          testID: 'plugin-confirm-connection',
        };
  } else if (waiting) {
    primaryAction = {
      label: t(
        waiting.status === 'waiting'
          ? 'plugins.authorization.checkAgain'
          : 'plugins.authorization.openAgain',
      ),
      onPress: waiting.status === 'waiting' ? check : () => void openConfirmation(waiting),
      testID: 'plugin-check-authorization',
    };
  } else {
    primaryAction = {
      label: t(state?.status === 'application-ready' ? `${textKey}.continue` : `${textKey}.start`),
      onPress: () => void begin(),
      testID: 'plugin-authorize',
    };
  }

  return (
    <>
      <RouteHeader title={t('plugins.connectTitle', { name })} />
      <PluginPage
        testID="plugin-interactive-connect"
        footer={
          <>
            {!isBusy ? (
              <>
                {isEditingApplication ? (
                  <Button variant="ghost" onPress={() => setExistingApplication(null)}>
                    {t('plugins.authorization.useExistingCancel')}
                  </Button>
                ) : (
                  <>
                    {waiting || review ? (
                      <Inline gap="compact" justify="center" wrap>
                        {waiting?.status === 'waiting' ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onPress={() => void openConfirmation(waiting)}
                          >
                            {t(
                              waiting.verificationAction === 'copy'
                                ? 'plugins.authorization.copyLink'
                                : 'plugins.authorization.openAgain',
                            )}
                          </Button>
                        ) : null}
                        <Button variant="ghost" size="sm" onPress={() => void cancel()}>
                          {t('plugins.authorization.cancel')}
                        </Button>
                      </Inline>
                    ) : (
                      <>
                        {children}
                        {state?.status === 'idle' && applicationFields ? (
                          <Button
                            variant="ghost"
                            onPress={() =>
                              setExistingApplication({ fields: {}, invalid: new Set() })
                            }
                            testID="plugin-use-existing"
                          >
                            {t('plugins.authorization.useExisting')}
                          </Button>
                        ) : null}
                      </>
                    )}
                    {applicationFields &&
                    state &&
                    state.status !== 'idle' &&
                    (error || state.status === 'application-ready') ? (
                      <Button
                        variant="ghost"
                        onPress={() =>
                          alert.confirm({
                            title: t('plugins.authorization.resetApplication'),
                            description: t('plugins.authorization.resetApplicationMessage'),
                            confirmLabel: t('plugins.authorization.resetApplication'),
                            onConfirm: () => void resetApplication(),
                          })
                        }
                      >
                        {t('plugins.authorization.resetApplication')}
                      </Button>
                    ) : null}
                  </>
                )}
              </>
            ) : null}
            <Button
              size="lg"
              loading={isBusy && progress !== 'connected'}
              disabled={primaryAction.disabled}
              onPress={primaryAction.onPress}
              testID={primaryAction.testID}
            >
              {primaryAction.label}
            </Button>
          </>
        }
      >
        <PluginIdentity entry={entry} />
        <ContentStack
          gap="group"
          accessibilityLiveRegion="polite"
          accessibilityState={{ busy: isBusy }}
        >
          {progress ? (
            <Typography.Heading>{progressTitle}</Typography.Heading>
          ) : error ? (
            <>
              <ContentState.Error
                layout="leading"
                title={t(`plugins.errors.${error}`)}
                description={t(`${textKey}.recovery`)}
              />
              {__DEV__ && diagnostic ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onPress={() =>
                    alert.show({
                      title: t('plugins.authorization.errorDetails'),
                      description: diagnostic,
                    })
                  }
                >
                  {t('plugins.authorization.errorDetails')}
                </Button>
              ) : null}
            </>
          ) : finalStatus ? (
            <ContentState.Error
              layout="leading"
              title={t(
                finalStatus === 'unsupported-account'
                  ? `${textKey}.unsupported-account`
                  : `plugins.authorization.${finalStatus}`,
              )}
            />
          ) : review ? (
            <View className="gap-3 rounded-2xl bg-secondary p-5">
              <Typography.Heading>
                {t('plugins.authorization.reviewAccount', { account: review.accountLabel })}
              </Typography.Heading>
              <Typography.Description>
                {t(
                  review.requiresDisconnect
                    ? 'plugins.authorization.requiresDisconnect'
                    : 'plugins.authorization.confirmAccountHint',
                )}
              </Typography.Description>
            </View>
          ) : waiting ? (
            <ContentStack gap="item">
              <Typography.Heading>
                {t(`${textKey}.stages.${waiting.stage}.waiting`)}
              </Typography.Heading>
              <Typography.Description>
                {t(
                  waiting.status === 'waiting' && waiting.verificationAction === 'copy'
                    ? 'plugins.authorization.returnFromApp'
                    : waiting.status === 'callback'
                      ? 'plugins.authorization.returnFromCallback'
                      : 'plugins.authorization.returnToCherry',
                  { name },
                )}
              </Typography.Description>
              {waiting.status === 'waiting' && waiting.userCode ? (
                <Typography.Body selectable emphasis="medium">
                  {t('plugins.authorization.userCode', { code: waiting.userCode })}
                </Typography.Body>
              ) : null}
            </ContentStack>
          ) : state?.status === 'application-ready' ? (
            <ContentState.Empty
              layout="leading"
              title={t('plugins.authorization.applicationPrepared')}
              description={t('plugins.authorization.applicationReady', {
                applicationId: state.applicationId,
              })}
            />
          ) : (
            <Typography.Body>
              {t(isEditingApplication ? `${textKey}.useExistingSetup` : `${textKey}.setup`)}
            </Typography.Body>
          )}
          {isEditingApplication && existingApplication && applicationFields ? (
            <CredentialFields
              pluginId={entry.id}
              fields={applicationFields}
              values={existingApplication.fields}
              invalidFields={existingApplication.invalid}
              disabled={isBusy}
              onChange={(fieldId, value) =>
                setExistingApplication((previous) => {
                  if (!previous) return previous;
                  const invalid = new Set(previous.invalid);
                  invalid.delete(fieldId);
                  return { fields: { ...previous.fields, [fieldId]: value }, invalid };
                })
              }
              onSubmit={() => void submitExistingApplication()}
            />
          ) : null}
        </ContentStack>
        <ContentStack gap="item">
          <Typography.Body accessibilityRole="header" emphasis="strong">
            {t('plugins.privacy')}
          </Typography.Body>
          <Typography.Description>{t(`${textKey}.permissions`)}</Typography.Description>
          <Typography.Description>{t('plugins.credentialPrivacy')}</Typography.Description>
        </ContentStack>
      </PluginPage>
    </>
  );
}
