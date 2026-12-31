import {
  Button,
  ContentState,
  Input,
  InteractionCard,
  TextField,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { clearInitialURL } from 'expo-linking';
import { useFocusEffect } from 'expo-router';
import { useState } from 'react';

import { PluginConnect, type PluginConnectLayoutProps } from '@/frontend/components/PluginConnect';
import { ProviderAccountSection } from '@/frontend/components/ProviderConfiguration';
import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useI18n } from '@/frontend/i18n';
import { openAuthBrowserSession, openInAppBrowser } from '@/frontend/utils/openExternalUrl';
import {
  ServicePlanSchema,
  type ServiceApproval,
  type ServiceStep,
} from '@/shared/contracts/serviceSetup';

import type { PendingToolApproval, ToolApprovalRespondInput } from '../../ToolApprovalContent';
import { DockHeader } from '../InteractionDockContent';

type Props = {
  approval: PendingToolApproval;
  avoidKeyboard: boolean;
  onCollapse(): void;
  onHeightChange(height: number): void;
  onRespond(input: ToolApprovalRespondInput): Promise<void>;
};

type Operation = (signal: AbortSignal) => Promise<void>;

export function ServiceSetupDock({
  approval,
  avoidKeyboard,
  onCollapse,
  onHeightChange,
  onRespond,
}: Props) {
  const { t } = useI18n();
  const setup = useBackendModule('serviceSetup');
  const [request] = useState<ServiceApproval | undefined>(() => {
    const parsed = ServicePlanSchema.safeParse(approval.input);
    return parsed.success ? { approvalId: approval.approvalId, plan: parsed.data } : undefined;
  });
  const [step, setStep] = useState<ServiceStep>();
  const [failed, setFailed] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [pluginAttempt, setPluginAttempt] = useState(() => new AbortController());
  const { run, abort, isRunning } = useAsyncAction();
  const response = useAsyncAction();
  const respond = (approved: boolean) =>
    response.run(async () => {
      if (!approved) {
        pluginAttempt.abort();
        abort();
        setStopped(true);
      }
      try {
        await onRespond({ approvalId: approval.approvalId, approved });
      } finally {
        if (!approved) setPluginAttempt(new AbortController());
        setStopped(false);
      }
    });

  // A persisted approval is only an intent. Always resume from the business service's state.
  const advance = (operation?: Operation) => {
    if (!request) return;
    void run(async ({ signal, isCurrent }) => {
      setFailed(false);
      let error = false;
      if (operation) {
        try {
          await operation(signal);
        } catch {
          error = true;
        }
      }
      if (!isCurrent()) return;
      try {
        const next = await setup.inspect(request);
        if (!isCurrent()) return;
        setStep(next);
        if (next.type === 'ready') await respond(true);
        else setFailed(error);
      } catch {
        if (isCurrent()) {
          setStep(undefined);
          setFailed(true);
        }
      }
    });
  };
  useFocusEffect(
    useCommittedCallback(() => {
      advance();
    }),
  );
  const busy = isRunning || response.isRunning;
  const plan = request?.plan;
  const name =
    plan?.kind === 'plugin' && (step?.type === 'plugin' || step?.type === 'enable-plugin')
      ? t(`plugins.catalog.${step.entry.id}.name`)
      : plan?.name;
  const title = name ? t('plugins.connectTitle', { name }) : t('chat.builtinTool.app.connect');
  const error = !request || failed;
  return (
    <InteractionCard
      avoidKeyboard={avoidKeyboard}
      header={<DockHeader title={title} subtitle={plan?.destination} onCollapse={onCollapse} />}
      footer={
        <InteractionCard.Action
          label={t('common.cancel')}
          tone="secondary"
          disabled={response.isRunning}
          onPress={() => void respond(false)}
          testID="service-setup-cancel"
        />
      }
      onHeightChange={onHeightChange}
      testID="service-setup-dock"
    >
      <InteractionCard.Body>
        <ContentStack gap="group">
          {error ? (
            <Typography.Caption accessibilityRole="alert" tone="error">
              {t(
                step?.type === 'provider' && step.authorized
                  ? 'chat.connection.saved'
                  : !step
                    ? 'remoteAgent.interactionUnavailable'
                    : 'chat.connection.failed',
              )}
            </Typography.Caption>
          ) : null}
          {request && !stopped ? (
            !step || step.type === 'ready' ? (
              busy ? (
                <ContentState.Loading title={t('plugins.authorization.connecting')} />
              ) : (
                <Button onPress={() => advance()}>{t('common.retry')}</Button>
              )
            ) : step.type === 'enable-plugin' ? (
              <Button
                disabled={busy}
                loading={busy}
                onPress={() => advance((signal) => setup.enablePlugin(request, signal))}
              >
                {t('plugins.connect')}
              </Button>
            ) : step.type === 'plugin' ? (
              <PluginConnect
                layout={PluginBody}
                entry={step.entry}
                task={{
                  signal: pluginAttempt.signal,
                  check: async () => {
                    const current = await setup.inspect(request);
                    if (current.type !== 'plugin')
                      throw new Error('Connection is no longer pending');
                  },
                  connected: () => advance(),
                }}
              />
            ) : (
              <>
                <Typography.Description>{t('chat.connection.private')}</Typography.Description>
                {step.type === 'provider' ? (
                  <ProviderConnection step={step} request={request} busy={busy} advance={advance} />
                ) : (
                  <McpConnection step={step} request={request} busy={busy} advance={advance} />
                )}
              </>
            )
          ) : null}
        </ContentStack>
      </InteractionCard.Body>
    </InteractionCard>
  );
}

function PluginBody({ children, footer }: PluginConnectLayoutProps) {
  return (
    <ContentStack gap="group">
      {children}
      {footer}
    </ContentStack>
  );
}

type ConnectionProps<K extends ServiceStep['type']> = {
  step: Extract<ServiceStep, { type: K }>;
  request: ServiceApproval;
  busy: boolean;
  advance(operation: Operation): void;
};

function ProviderConnection({ step, request, busy, advance }: ConnectionProps<'provider'>) {
  const { t } = useI18n();
  const setup = useBackendModule('serviceSetup');
  const { plan } = request;
  const [manual, setManual] = useState(false);
  const configure = (key?: string) =>
    advance((signal) => setup.configureProvider(request, signal, key));
  const [signingIn, setSigningIn] = useState(false);
  const useKey = step.key && (manual || !step.signIn);
  return (
    <>
      <Typography.Description>
        {plan.modelId
          ? t('chat.connection.model', { model: plan.modelId })
          : t('chat.connection.provider')}
      </Typography.Description>
      {step.authorized ? (
        <Button
          loading={busy}
          disabled={busy}
          onPress={() => configure()}
          testID="service-setup-provider"
        >
          {t('plugins.authorize')}
        </Button>
      ) : (
        <>
          {useKey ? (
            <>
              <PrivateField
                label={t('settings.provider.apiService.apiKey')}
                busy={busy}
                send={configure}
              />
              {step.keyUrl ? (
                <Button
                  variant="link"
                  onPress={() =>
                    void openInAppBrowser(step.keyUrl!, { fallbackToSystemBrowser: true })
                  }
                >
                  {t('onboarding.connection.getKey')}
                </Button>
              ) : null}
            </>
          ) : (
            <ProviderAccountSection
              account={{ capabilities: step.capabilities, onBusyChange: setSigningIn }}
              browserPolicy="automatic"
              providerName={plan.name}
              providerId={plan.target}
              importPreset={(signal) => setup.prepareSignIn(request, signal)}
              onSignedIn={() => configure()}
            />
          )}
          {!signingIn && step.signIn && step.key ? (
            <Button disabled={busy} variant="ghost" onPress={() => setManual(!manual)}>
              {manual
                ? t('settings.provider.account.login', { name: plan.name })
                : t('settings.provider.apiService.addApiKey')}
            </Button>
          ) : null}
        </>
      )}
    </>
  );
}

function McpConnection({ request, busy, step, advance }: ConnectionProps<'mcp'>) {
  const { t } = useI18n();
  const setup = useBackendModule('serviceSetup');
  const mcp = useBackendModule('mcp');
  const [manual, setManual] = useState<'bearer' | 'headers'>();
  const login = async (signal: AbortSignal) => {
    const attempt = await setup.beginMcpLogin(request, signal);
    const cancel = () => mcp.cancelOAuth(attempt.attemptId);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      signal.throwIfAborted();
      const result = await openAuthBrowserSession(attempt.authorizationUrl, attempt.redirectUrl);
      signal.throwIfAborted();
      if (result.type !== 'success') return;
      clearInitialURL();
      const step = await setup.inspect(request);
      if (step.type !== 'mcp' || !step.canAuthorize) return;
      signal.throwIfAborted();
      await mcp.completeOAuth(attempt.attemptId, result.url);
    } finally {
      signal.removeEventListener('abort', cancel);
      cancel();
    }
  };
  return (
    <>
      <Typography.Description>{t('chat.connection.mcp')}</Typography.Description>
      {manual && step.canAuthorize ? (
        <PrivateField
          key={manual}
          label={t(manual === 'headers' ? 'settings.mcp.fields.headers' : 'chat.connection.token')}
          busy={busy}
          send={(value) =>
            advance((signal) => setup.connectMcp(request, signal, { type: manual, value }))
          }
        />
      ) : (
        <>
          <Button
            disabled={busy}
            loading={busy}
            onPress={() => advance((signal) => setup.connectMcp(request, signal))}
            testID="service-setup-mcp"
          >
            {t('plugins.authorize')}
          </Button>
          {step.canAuthorize ? (
            <Button variant="ghost" disabled={busy} onPress={() => advance(login)}>
              {t('settings.provider.account.login', { name: 'OAuth' })}
            </Button>
          ) : null}
        </>
      )}
      {step.canAuthorize ? (
        <>
          {manual === 'headers' ? (
            <Typography.Description>{t('settings.mcp.fields.headersHint')}</Typography.Description>
          ) : null}
          <Button
            variant="ghost"
            disabled={busy}
            onPress={() => setManual(manual ? undefined : 'bearer')}
          >
            {t(manual ? 'common.back' : 'chat.connection.token')}
          </Button>
          {!manual ? (
            <Button variant="ghost" disabled={busy} onPress={() => setManual('headers')}>
              {t('settings.mcp.fields.headers')}
            </Button>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function PrivateField({
  label,
  busy,
  send,
}: {
  label: string;
  busy: boolean;
  send: (text: string) => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const submit = () => {
    if (!value.trim() || busy) return;
    send(value.trim());
    setValue('');
  };
  return (
    <>
      <TextField disabled={busy}>
        <TextField.Label>{label}</TextField.Label>
        <Input
          type="password"
          accessibilityLabel={label}
          visibilityAccessibilityLabels={{
            hide: t('plugins.hideCredential'),
            show: t('plugins.showCredential'),
          }}
          value={value}
          onChangeText={setValue}
          disabled={busy}
          onSubmitEditing={submit}
          returnKeyType="done"
          testID="service-setup-private"
        />
      </TextField>
      <Button
        loading={busy}
        disabled={!value.trim() || busy}
        onPress={submit}
        testID="service-setup-submit"
      >
        {t('plugins.authorize')}
      </Button>
    </>
  );
}
