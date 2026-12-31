import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  BrandAvatar,
  Button,
  ContentState,
  Input,
  InteractionCard,
  TextField,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { clearInitialURL } from 'expo-linking';
import { useFocusEffect } from 'expo-router';
import { type ReactNode, useState } from 'react';

import { aiFailureReasonTitleKey } from '@/frontend/components/AiFailure';
import { ProviderBrandAvatar } from '@/frontend/components/Avatar';
import { PluginConnect } from '@/frontend/components/PluginConnect';
import { PluginIcon } from '@/frontend/components/PluginIcon';
import { ProviderAccountSection } from '@/frontend/components/ProviderConfiguration';
import { useBackendModule } from '@/frontend/data';
import { useMcpIcon } from '@/frontend/hooks/mcp/useMcpIcon';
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
import { DockActionRow, DockHeader } from '../InteractionDockContent';

type Props = {
  approval: PendingToolApproval;
  avoidKeyboard: boolean;
  onCollapse(): void;
  onHeightChange(height: number): void;
  onRespond(input: ToolApprovalRespondInput): Promise<void>;
};

type Operation = (signal: AbortSignal) => Promise<void | 'model-unavailable'>;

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
      setFailure(undefined);
      let error: TextKey | undefined;
      let missingModel = false;
      if (operation) {
        try {
          missingModel = (await operation(signal)) === 'model-unavailable';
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
        setStep(
          missingModel && next.type === 'provider' && next.authorized
            ? { type: 'model-unavailable', reason: 'missing' }
            : next,
        );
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
  const mcpIcon = useMcpIcon();
  const logo =
    plan?.kind === 'provider' ? (
      <ProviderBrandAvatar
        providerId={plan.target}
        providerName={plan.name}
        size={BrandAvatar.tileSize}
      />
    ) : plan?.kind === 'mcp' ? (
      <PluginIcon source={mcpIcon} />
    ) : step?.type === 'plugin' || step?.type === 'enable-plugin' ? (
      <PluginIcon icon={step.entry.icon} />
    ) : null;
  const subtitle = plan?.destination === `https://${name}` ? undefined : plan?.destination;
  const renderCard = (content: ReactNode, action?: ReactNode) => (
    <InteractionCard
      avoidKeyboard={avoidKeyboard}
      header={
        <Inline gap="item">
          {logo}
          <ContentStack size="remaining">
            <DockHeader title={title} subtitle={subtitle} onCollapse={onCollapse} />
          </ContentStack>
        </Inline>
      }
      footer={
        <DockActionRow
          action={action}
          dismiss={
            <InteractionCard.Action
              label={t('common.cancel')}
              tone="secondary"
              disabled={response.isRunning}
              onPress={() => void respond(false)}
              testID="service-setup-cancel"
            />
          }
        />
      }
      onHeightChange={onHeightChange}
      testID="service-setup-dock"
    >
      {error || content ? (
        <InteractionCard.Body>
          <ContentStack gap="control">
            {error ? (
              <Typography.Caption accessibilityRole="alert" tone="error">
                {t(error)}
              </Typography.Caption>
            ) : null}
            {content}
          </ContentStack>
        </InteractionCard.Body>
      ) : null}
    </InteractionCard>
  );
  if (!request || stopped) return renderCard(null);
  if (!step || step.type === 'ready')
    return busy
      ? renderCard(<ContentState.Loading title={t('plugins.authorization.connecting')} />)
      : renderCard(
          null,
          <InteractionCard.Action
            tone="primary"
            disabled={false}
            label={t('common.retry')}
            onPress={() => advance()}
          />,
        );
  if (step.type === 'model-unavailable') {
    return renderCard(
      <Typography.Description>
        {t(
          step.reason === 'disabled'
            ? 'settings.provider.models.management.disabled'
            : 'chat.errorPart.reason.modelNotFound',
        )}{' '}
        · {request.plan.modelId}
      </Typography.Description>,
      <InteractionCard.Action
        tone="primary"
        label={t('chat.connection.suggestModels')}
        onPress={() => void respond(true)}
        disabled={busy}
        loading={busy}
        testID="service-setup-alternatives"
      />,
    );
  }
  if (step.type === 'enable-plugin') {
    return renderCard(
      null,
      <InteractionCard.Action
        tone="primary"
        disabled={busy}
        loading={busy}
        label={t('plugins.connect')}
        onPress={() => advance((signal) => setup.enablePlugin(request, signal))}
      />,
    );
  }
  if (step.type === 'plugin') {
    return (
      <PluginConnect
        entry={step.entry}
        task={{
          signal: pluginAttempt.signal,
          check: async () => {
            const current = await setup.inspect(request);
            if (current.type !== 'plugin') throw new Error('Connection is no longer pending');
          },
          connected: () => advance(),
        }}
        renderLayout={({ children, action, alternatives }) =>
          renderCard(
            <>
              {children}
              {alternatives}
            </>,
            action ? (
              <Button
                shape="pill"
                disabled={action.disabled}
                loading={action.loading}
                testID={action.testID}
                onPress={action.onPress}
              >
                <Button.Label numberOfLines={2}>{action.label}</Button.Label>
              </Button>
            ) : null,
          )
        }
      />
    );
  }

  const props = { request, busy, advance, renderCard };
  return step.type === 'mcp' ? (
    <McpConnection {...props} step={step} />
  ) : (
    <ProviderConnection {...props} step={step} />
  );
}

type ConnectionProps<K extends ServiceStep['type']> = {
  step: Extract<ServiceStep, { type: K }>;
  request: ServiceApproval;
  busy: boolean;
  advance(operation: Operation): void;
  renderCard(content: ReactNode, action?: ReactNode): ReactNode;
};

function ProviderConnection({
  step,
  request,
  busy,
  advance,
  renderCard,
}: ConnectionProps<'provider'>) {
  const { t } = useI18n();
  const setup = useBackendModule('serviceSetup');
  const { plan } = request;
  const [manual, setManual] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const configure = (key?: string) =>
    advance((signal) => setup.configureProvider(request, signal, key));
  const model = plan.modelId ? t('chat.connection.model', { model: plan.modelId }) : undefined;
  if (step.authorized) {
    return renderCard(
      <Typography.Description>{model ?? t('chat.connection.provider')}</Typography.Description>,
      <InteractionCard.Action
        tone="primary"
        loading={busy}
        disabled={busy}
        onPress={() => configure()}
        testID="service-setup-provider"
        label={t('plugins.authorize')}
      />,
    );
  }
  const toggle =
    step.signIn && step.key && !signingIn ? (
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onPress={() => setManual(!manual)}
        testID="service-setup-provider-method"
      >
        {manual
          ? t('settings.provider.account.login', { name: plan.name })
          : t('settings.provider.apiService.addApiKey')}
      </Button>
    ) : null;
  if (step.key && (manual || !step.signIn)) {
    const keyUrl = step.keyUrl;
    return (
      <PrivateField
        label={t('settings.provider.apiService.apiKey')}
        accessory={
          keyUrl ? (
            <Button
              variant="link"
              size="inline"
              disabled={busy}
              onPress={() => void openInAppBrowser(keyUrl, { fallbackToSystemBrowser: true })}
            >
              {t('chat.connection.getKey')}
            </Button>
          ) : null
        }
        busy={busy}
        send={configure}
      >
        {(fields, submit) =>
          renderCard(
            <>
              {model ? <Typography.Description>{model}</Typography.Description> : null}
              {fields}
              <Inline gap="compact" justify="between" wrap>
                <Typography.Caption fit="compress">
                  {t('chat.connection.private')}
                </Typography.Caption>
                {toggle}
              </Inline>
              {step.localCatalog ? (
                <Typography.Caption>{t('chat.connection.localCatalog')}</Typography.Caption>
              ) : null}
            </>,
            submit,
          )
        }
      </PrivateField>
    );
  }
  return (
    <ProviderAccountSection
      account={{ capabilities: step.capabilities, onBusyChange: setSigningIn }}
      browserPolicy="automatic"
      providerName={plan.name}
      providerId={plan.target}
      importPreset={(signal) => setup.prepareSignIn(request, signal)}
      onSignedIn={() => configure()}
    >
      {(section, signIn) =>
        renderCard(
          <>
            {model ? <Typography.Description>{model}</Typography.Description> : null}
            {signIn ? (
              <>
                {signIn.error ? (
                  <Typography.Caption tone="error" accessibilityRole="alert">
                    {signIn.error}
                  </Typography.Caption>
                ) : null}
                <Inline justify="between" gap="compact" wrap>
                  <Typography.Caption>
                    {t(
                      step.capabilities.apiKeys
                        ? 'settings.provider.config.accountKeysHint'
                        : 'settings.provider.account.signInHint',
                    )}
                  </Typography.Caption>
                  {toggle}
                </Inline>
              </>
            ) : (
              <>
                {section}
                {toggle}
              </>
            )}
          </>,
          signIn ? (
            <InteractionCard.Action
              tone="primary"
              disabled={busy || signIn.busy}
              loading={signIn.busy}
              label={t('settings.provider.account.login', { name: plan.name })}
              onPress={signIn.onPress}
              testID="provider-account-login"
            />
          ) : undefined,
        )
      }
    </ProviderAccountSection>
  );
}

function McpConnection({ request, busy, step, advance, renderCard }: ConnectionProps<'mcp'>) {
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
  const replaceWarning =
    step.renewal === 'headers' ? (
      <Typography.Description tone="warning">
        {t('chat.connection.replaceHeaders')}
      </Typography.Description>
    ) : null;
  if (manual && step.renewal !== 'oauth') {
    return (
      <PrivateField
        key={manual}
        headers={manual === 'headers'}
        label={t(manual === 'headers' ? 'settings.mcp.fields.headers' : 'chat.connection.token')}
        accessory={
          <Button
            variant="link"
            size="inline"
            disabled={busy}
            testID="service-setup-back"
            onPress={() => setManual(undefined)}
          >
            {t('common.back')}
          </Button>
        }
        busy={busy}
        send={(value) =>
          advance((signal) => setup.connectMcp(request, signal, { type: manual, value }))
        }
      >
        {(fields, submit) =>
          renderCard(
            <>
              {replaceWarning}
              {fields}
              <Typography.Caption>{t('chat.connection.localPrivate')}</Typography.Caption>
            </>,
            submit,
          )
        }
      </PrivateField>
    );
  }
  const connect = () => advance((signal) => setup.connectMcp(request, signal));
  const reauthorize = step.renewal === 'oauth';
  return renderCard(
    <>
      <Typography.Caption>{t('chat.connection.mcp')}</Typography.Caption>
      {replaceWarning}
      <Inline gap="compact" wrap>
        {reauthorize ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            testID="service-setup-mcp"
            onPress={connect}
          >
            {t('common.retry')}
          </Button>
        ) : (
          <>
            {step.canAuthorize && !step.renewal ? (
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                testID="service-setup-oauth"
                onPress={() => advance(login)}
              >
                {t('settings.provider.account.login', { name: 'OAuth' })}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              testID="service-setup-token"
              onPress={() => setManual('bearer')}
            >
              {t('chat.connection.token')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              testID="service-setup-headers"
              onPress={() => setManual('headers')}
            >
              {t('settings.mcp.fields.headers')}
            </Button>
          </>
        )}
      </Inline>
    </>,
    <InteractionCard.Action
      tone="primary"
      disabled={busy}
      loading={busy}
      onPress={reauthorize ? () => advance(login) : connect}
      testID={reauthorize ? 'service-setup-reauthorize' : 'service-setup-mcp'}
      label={t(
        reauthorize
          ? 'settings.mcp.oauth.reconnect'
          : step.renewal
            ? 'common.retry'
            : 'chat.connection.direct',
      )}
    />,
  );
}

function PrivateField({
  children,
  label,
  accessory,
  busy,
  headers = false,
  send,
}: {
  children(fields: ReactNode, submit: ReactNode): ReactNode;
  label: string;
  accessory: ReactNode;
  busy: boolean;
  headers?: boolean;
  send: (text: string) => void;
}) {
  const { t, format } = useI18n();
  // Password inputs are single-line. Each header stays private and can be corrected independently.
  const [rows, setRows] = useState([{ id: 0, value: '' }]);
  const valid = rows.every((row) => row.value.trim());
  const submit = () => {
    if (!valid || busy) return;
    send(rows.map((row) => row.value.trim()).join('\n'));
  };
  const fields = (
    <TextField disabled={busy}>
      <Inline justify="between" gap="compact" wrap>
        <TextField.Label>{label}</TextField.Label>
        {accessory}
      </Inline>
      {rows.map(({ id, value }, index) => {
        const fieldLabel = headers
          ? t('chat.connection.header', { index: format.number(index + 1) })
          : label;
        return (
          <Inline key={id} gap="compact">
            <ContentStack size="remaining">
              <Input
                type="password"
                autoFocus={headers && index > 0}
                accessibilityLabel={fieldLabel}
                placeholder={headers ? 'Key=Value' : undefined}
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
            </ContentStack>
            {headers && rows.length > 1 ? (
              <Button
                disabled={busy}
                size="sm"
                variant="ghost"
                icon={<XIcon />}
                accessibilityLabel={t('chat.connection.removeHeader', {
                  index: format.number(index + 1),
                })}
                testID={'service-setup-remove-header-' + id}
                onPress={() => setRows((current) => current.filter((row) => row.id !== id))}
              />
            ) : null}
          </Inline>
        );
      })}
      {headers ? (
        <Inline>
          <Button
            testID="service-setup-add-header"
            icon={<PlusIcon />}
            variant="ghost"
            size="sm"
            disabled={busy || !valid}
            onPress={() =>
              setRows((current) => [...current, { id: current.at(-1)!.id + 1, value: '' }])
            }
          >
            {t('common.add')}
          </Button>
        </Inline>
      ) : null}
    </TextField>
  );
  return children(
    fields,
    <InteractionCard.Action
      tone="primary"
      label={t('plugins.authorize')}
      loading={busy}
      disabled={!valid || busy}
      onPress={submit}
      testID="service-setup-submit"
    />,
  );
}
