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
import { type ReactNode, useState } from 'react';

import { aiFailureReasonTitleKey } from '@/frontend/components/AiFailure';
import { PluginConnect, type PluginConnectLayoutProps } from '@/frontend/components/PluginConnect';
import { ProviderAccountSection } from '@/frontend/components/ProviderConfiguration';
import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useI18n, type TextKey } from '@/frontend/i18n';
import { openAuthBrowserSession, openInAppBrowser } from '@/frontend/utils/openExternalUrl';
import { ModelPullError } from '@/shared/contracts/models';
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
  const [failure, setFailure] = useState<TextKey>();
  const [stopped, setStopped] = useState(false);
  const { run, abort, isRunning } = useAsyncAction();
  const response = useAsyncAction();
  const respond = (approved: boolean) =>
    response.run(async () => {
      if (!approved) {
        abort();
        setStopped(true);
      }
      try {
        await onRespond({ approvalId: approval.approvalId, approved });
      } finally {
        setStopped(false);
      }
    });

  // A persisted approval is only an intent. Always resume from the business service's state.
  const advance = (operation?: Operation) => {
    if (!request) return;
    void run(async ({ signal, isCurrent }) => {
      setFailure(undefined);
      let error: TextKey | undefined;
      if (operation) {
        try {
          await operation(signal);
        } catch (cause) {
          const reason = cause instanceof ModelPullError ? cause.failure.reasonCode : undefined;
          error =
            reason === 'auth'
              ? 'onboarding.model.error.authentication'
              : (aiFailureReasonTitleKey(reason) ?? 'chat.connection.failed');
        }
      }
      if (!isCurrent()) return;
      try {
        const next = await setup.inspect(request);
        if (!isCurrent()) return;
        setStep(next);
        if (next.type === 'ready') await respond(true);
        else
          setFailure(
            error &&
              next.type === 'provider' &&
              next.authorized &&
              error === 'chat.connection.failed'
              ? 'chat.connection.saved'
              : error,
          );
      } catch {
        if (isCurrent()) {
          setStep(undefined);
          setFailure('remoteAgent.interactionUnavailable');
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
  const error = request ? failure : 'remoteAgent.interactionUnavailable';
  const renderCard = (content: ReactNode, action?: ReactNode) => (
    <InteractionCard
      avoidKeyboard={avoidKeyboard}
      header={<DockHeader title={title} subtitle={plan?.destination} onCollapse={onCollapse} />}
      footer={
        <ContentStack gap="control">
          {action}
          <InteractionCard.Action
            label={t('common.cancel')}
            tone="secondary"
            disabled={response.isRunning}
            onPress={() => void respond(false)}
            testID="service-setup-cancel"
          />
        </ContentStack>
      }
      onHeightChange={onHeightChange}
      testID="service-setup-dock"
    >
      <InteractionCard.Body>
        <ContentStack gap="group">
          {error ? (
            <Typography.Caption accessibilityRole="alert" tone="error">
              {t(error)}
            </Typography.Caption>
          ) : null}
          {content}
        </ContentStack>
      </InteractionCard.Body>
    </InteractionCard>
  );
  if (!request || stopped) return renderCard(null);
  if (!step || step.type === 'ready')
    return renderCard(
      busy ? (
        <ContentState.Loading title={t('plugins.authorization.connecting')} />
      ) : (
        <Button onPress={() => advance()}>{t('common.retry')}</Button>
      ),
    );
  if (step.type === 'mcp')
    return (
      <McpConnection
        step={step}
        request={request}
        busy={busy}
        advance={advance}
        renderCard={renderCard}
      />
    );
  return renderCard(
    step.type === 'enable-plugin' ? (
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
          check: async () => {
            const current = await setup.inspect(request);
            if (current.type !== 'plugin') throw new Error('Connection is no longer pending');
          },
          connected: () => advance(),
        }}
      />
    ) : (
      <>
        <Typography.Description>{t('chat.connection.private')}</Typography.Description>

        <ProviderConnection step={step} request={request} busy={busy} advance={advance} />
      </>
    ),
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
      {step.localCatalog && useKey ? (
        <Typography.Caption>{t('chat.connection.localCatalog')}</Typography.Caption>
      ) : null}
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

function McpConnection({
  request,
  busy,
  step,
  advance,
  renderCard,
}: ConnectionProps<'mcp'> & {
  renderCard(content: ReactNode, action?: ReactNode): ReactNode;
}) {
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
  const description = (
    <>
      <Typography.Description>{t('chat.connection.private')}</Typography.Description>
      <Typography.Description>{t('chat.connection.mcp')}</Typography.Description>
      {step.renewal === 'headers' ? (
        <Typography.Description>{t('chat.connection.replaceHeaders')}</Typography.Description>
      ) : null}
    </>
  );
  if (manual && step.renewal !== 'oauth') {
    return (
      <PrivateField
        key={manual}
        headers={manual === 'headers'}
        label={t(manual === 'headers' ? 'settings.mcp.fields.headers' : 'chat.connection.token')}
        busy={busy}
        send={(value) =>
          advance((signal) => setup.connectMcp(request, signal, { type: manual, value }))
        }
      >
        {(fields, submit) =>
          renderCard(
            <>
              {description}
              {fields}
              <Button
                variant="ghost"
                disabled={busy}
                testID="service-setup-token"
                onPress={() => setManual(undefined)}
              >
                {t('common.back')}
              </Button>
            </>,
            submit,
          )
        }
      </PrivateField>
    );
  }
  return renderCard(
    <>
      {description}
      {step.renewal === 'oauth' ? (
        <Button
          disabled={busy}
          loading={busy}
          onPress={() => advance(login)}
          testID="service-setup-reauthorize"
        >
          {t('settings.mcp.oauth.reconnect')}
        </Button>
      ) : null}
      <Button
        disabled={busy}
        loading={busy}
        variant={step.renewal ? 'ghost' : undefined}
        onPress={() => advance((signal) => setup.connectMcp(request, signal))}
        testID="service-setup-mcp"
      >
        {t(step.renewal ? 'common.retry' : 'plugins.authorize')}
      </Button>
      {step.canAuthorize && !step.renewal ? (
        <Button variant="ghost" disabled={busy} onPress={() => advance(login)}>
          {t('settings.provider.account.login', { name: 'OAuth' })}
        </Button>
      ) : null}
      {step.renewal !== 'oauth' ? (
        <>
          <Button
            variant="ghost"
            disabled={busy}
            testID="service-setup-token"
            onPress={() => setManual('bearer')}
          >
            {t('chat.connection.token')}
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            testID="service-setup-headers"
            onPress={() => setManual('headers')}
          >
            {t('settings.mcp.fields.headers')}
          </Button>
        </>
      ) : null}
    </>,
  );
}

function PrivateField({
  children,
  label,
  busy,
  headers = false,
  send,
}: {
  children?(fields: ReactNode, submit: ReactNode): ReactNode;
  label: string;
  busy: boolean;
  headers?: boolean;
  send: (text: string) => void;
}) {
  const { t } = useI18n();
  // Password inputs are single-line. Each header stays private and can be corrected independently.
  const [rows, setRows] = useState([{ id: 0, value: '' }]);
  const valid = rows.every((row) => row.value.trim());
  const submit = () => {
    if (!valid || busy) return;
    send(rows.map((row) => row.value.trim()).join('\n'));
  };
  const fields = (
    <>
      {headers ? (
        <Typography.Description>{t('settings.mcp.fields.headersHint')}</Typography.Description>
      ) : null}
      {rows.map(({ id, value }, index) => (
        <ContentStack gap="compact" key={id}>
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
              onChangeText={(text) =>
                setRows((current) =>
                  current.map((row) => (row.id === id ? { id, value: text } : row)),
                )
              }
              disabled={busy}
              onSubmitEditing={headers ? undefined : submit}
              returnKeyType="done"
              testID={index === 0 ? 'service-setup-private' : 'service-setup-private-' + id}
            />
          </TextField>
          {headers && rows.length > 1 ? (
            <Button
              disabled={busy}
              size="sm"
              variant="ghost"
              onPress={() => setRows((current) => current.filter((row) => row.id !== id))}
            >
              {t('common.remove')}
            </Button>
          ) : null}
        </ContentStack>
      ))}
      {headers ? (
        <Button
          testID="service-setup-add-header"
          variant="ghost"
          disabled={busy || !valid}
          onPress={() =>
            setRows((current) => [...current, { id: current.at(-1)!.id + 1, value: '' }])
          }
        >
          {t('common.add')}
        </Button>
      ) : null}
    </>
  );
  const action = (
    <InteractionCard.Action
      tone="primary"
      label={t('plugins.authorize')}
      loading={busy}
      disabled={!valid || busy}
      onPress={submit}
      testID="service-setup-submit"
    />
  );
  return children ? (
    children(fields, action)
  ) : (
    <>
      {fields}
      {action}
    </>
  );
}
