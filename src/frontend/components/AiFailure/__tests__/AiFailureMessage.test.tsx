import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { Platform } from 'react-native';
import { act, create } from 'react-test-renderer';

import { loadLocaleCatalog } from '@/frontend/i18n/resources';
import { CLOUD_PROVIDER_ID, CloudModelSchema, type CloudState } from '@/shared/contracts/cloud';
import {
  PROVIDER_ACCOUNT_ERROR_CODES,
  type ProviderAccountErrorReason,
} from '@/shared/contracts/providerAccounts';
import { APP_LANGUAGES, DEFAULT_APP_LANGUAGE } from '@/shared/utils/languages';

import { AiFailureMessage, AiFailureModelSwitchContext } from '../AiFailureMessage';

const mockPush = jest.fn();
const mockOpenSubscriptionSheet = jest.fn();
const mockUseCloud = jest.fn();

jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('@/frontend/appShell/cloud/subscriptionSheetStore', () => ({
  openSubscriptionSheet: (...args: unknown[]) => mockOpenSubscriptionSheet(...args),
}));
jest.mock('@/frontend/data', () => ({ useQuery: () => ({ data: [] }) }));
jest.mock('@/frontend/hooks/useCloud', () => ({ useCloud: () => mockUseCloud() }));
jest.mock('@/frontend/components/MessageDetail', () => ({ MessageDetailText: () => null }));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Button: (props: object) => createElement('Button', props),
    MessagePart: { Error: (props: object) => createElement('MessagePartError', props) },
  };
});

const emptyCloud: CloudState = {
  phase: 'ready',
  account: null,
  models: [],
  plans: null,
  isRefreshing: false,
};

const englishCatalog = loadLocaleCatalog(DEFAULT_APP_LANGUAGE);

async function createTestI18n(language: string, catalog: typeof englishCatalog) {
  const i18n = createInstance();
  await i18n.init({
    lng: language,
    fallbackLng: false,
    keySeparator: false,
    resources: { [language]: { translation: catalog } },
  });
  return i18n;
}

describe('AiFailureMessage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseCloud.mockReturnValue({ state: emptyCloud });
  });
  afterEach(() => jest.restoreAllMocks());

  test.each(APP_LANGUAGES.map(({ value }) => value))(
    'shows only safe parameter diagnostics inline for %s',
    async (language) => {
      const catalog = loadLocaleCatalog(language);
      const i18n = await createTestI18n(language, catalog);
      for (const parameter of ['reasoning_effort', 'temperature']) {
        let renderer!: ReturnType<typeof create>;
        act(() => {
          renderer = create(
            <I18nextProvider i18n={i18n}>
              <AiFailureMessage
                data={{
                  reasonCode: 'invalid_input',
                  retryable: true,
                  message: 'private stack trace',
                  source: { layer: 'provider', code: 'provider_error' },
                  context: {
                    statusCode: 400,
                    responseBody: JSON.stringify({
                      error: {
                        param: parameter,
                        type: 'invalid_request_error',
                        message: 'Bearer sk-secret',
                      },
                    }),
                  },
                }}
              />
            </I18nextProvider>,
          );
        });
        const { message } = renderer.root.findByType('MessagePartError').props;
        expect(message).toContain('HTTP 400');
        expect(message).toContain('invalid_request_error');
        expect(message).toContain(parameter);
        expect(message).not.toMatch(/private|stack|Bearer|sk-secret|chat.errorPart/);
        act(() => renderer.unmount());
      }
    },
  );

  test.each([
    ['attachment_model_unsupported', DEFAULT_APP_LANGUAGE, 'attachments.issue.model-unsupported'],
    ['attachment_unavailable', 'zh-CN', 'attachments.issue.unavailable'],
  ] as const)(
    'shows localized inline attachment copy for %s',
    async (code, language, messageKey) => {
      const catalog = loadLocaleCatalog(language);
      const i18n = await createTestI18n(language, catalog);
      const diagnostic = 'The attached PDF could not be sent.';
      let renderer!: ReturnType<typeof create>;
      act(() => {
        renderer = create(
          <I18nextProvider i18n={i18n}>
            <AiFailureMessage
              data={{
                code: 'EXECUTION_FAILED',
                reasonCode: 'unknown',
                retryable: false,
                message: diagnostic,
                source: { layer: 'provider', code },
              }}
              message={diagnostic}
            />
          </I18nextProvider>,
        );
      });
      const { title, message } = renderer.root.findByType('MessagePartError').props;
      expect(title).toBe(catalog['attachments.sendRejected']);
      expect(message).toBe(catalog[messageKey]);
      expect(message).not.toBe(diagnostic);
      act(() => renderer.unmount());
    },
  );

  test.each(APP_LANGUAGES.map(({ value }) => value))(
    'shows the localized streaming recovery inline for %s',
    async (language) => {
      const catalog = loadLocaleCatalog(language);
      const i18n = await createTestI18n(language, catalog);
      let renderer!: ReturnType<typeof create>;
      act(() => {
        renderer = create(
          <I18nextProvider i18n={i18n}>
            <AiFailureMessage
              data={{
                code: 'EXECUTION_FAILED',
                reasonCode: 'unknown',
                retryable: false,
                message: 'English diagnostic detail',
                source: { layer: 'provider', code: 'non_streaming_mode_unsupported' },
              }}
            />
          </I18nextProvider>,
        );
      });
      const { title, message } = renderer.root.findByType('MessagePartError').props;
      expect(title).toBe(catalog['chat.errorPart.reason.streamingRequired']);
      expect(message).toBe(catalog['chat.errorPart.message.streamingRequired']);
      expect(typeof message).toBe('string');
      expect(message).not.toBe('English diagnostic detail');
      expect(renderer.root.findAllByType('MessagePartError')).toHaveLength(1);
      expect(renderer.root.findAllByType('Button' as never)).toHaveLength(0);
      if (language === 'en-US') {
        expect(title).toBe('Streaming required');
        expect(message).toBe(
          'This model’s transport requires streaming. Turn on streaming for this model.',
        );
      } else {
        expect(message).not.toBe(englishCatalog['chat.errorPart.message.streamingRequired']);
      }
      act(() => renderer.unmount());
    },
  );

  test.each(APP_LANGUAGES.map(({ value }) => value))(
    'shows the localized output limit guidance inline for %s',
    async (language) => {
      const catalog = loadLocaleCatalog(language);
      const i18n = await createTestI18n(language, catalog);
      let renderer!: ReturnType<typeof create>;
      act(() => {
        renderer = create(
          <I18nextProvider i18n={i18n}>
            <AiFailureMessage
              data={{
                code: 'EXECUTION_FAILED',
                reasonCode: 'unknown',
                retryable: true,
                message: 'The model reached its output token limit before producing a reply.',
                source: { layer: 'provider', code: 'output_length_limit' },
                context: { finishReason: 'incomplete.max_output_tokens' },
              }}
            />
          </I18nextProvider>,
        );
      });
      const { title, message } = renderer.root.findByType('MessagePartError').props;
      expect(title).toBe(catalog['chat.errorPart.reason.outputLengthLimit']);
      expect(message).toBe(catalog['chat.errorPart.message.outputLengthLimit']);
      if (language === 'en-US') {
        expect(title).toBe('Output limit reached');
      } else {
        expect(message).not.toBe(englishCatalog['chat.errorPart.message.outputLengthLimit']);
      }
      act(() => renderer.unmount());
    },
  );

  describe.each([
    {
      code: 'amd_access_denied',
      messageKey: 'cloud.amd.accessDenied',
      copy: {
        'en-US':
          'Your account does not have access to this AMD model. Check your AMD status in CherryAI or choose another model.',
        'zh-CN': '当前账号无权使用此 AMD 模型，请在 CherryAI 查看 AMD 状态或切换其他模型。',
      },
    },
    {
      code: undefined,
      messageKey: 'chat.errorPart.message.permission',
      copy: {
        'en-US':
          'Your account does not have permission to use this model. Check your provider account permissions or choose another model.',
        'zh-CN': '当前账户无权使用此模型，请检查服务商账户权限或切换其他模型。',
      },
    },
  ])('permission guidance for $messageKey', ({ code, messageKey, copy }) => {
    test.each(
      APP_LANGUAGES.flatMap(({ value: language }) =>
        [true, false].map((retryable) => ({ language, retryable })),
      ),
    )('shows localized copy for $language (retryable: $retryable)', async (scenario) => {
      const { language, retryable } = scenario;
      const catalog = loadLocaleCatalog(language);
      const i18n = await createTestI18n(language, catalog);
      let renderer!: ReturnType<typeof create>;
      act(() => {
        renderer = create(
          <I18nextProvider i18n={i18n}>
            <AiFailureMessage data={{ code, reasonCode: 'permission', retryable }} />
          </I18nextProvider>,
        );
      });
      const { title, message } = renderer.root.findByType('MessagePartError').props;
      act(() => renderer.unmount());

      expect(title).toBe(catalog['chat.errorPart.reason.permission']);
      expect(message).toBe(catalog[messageKey]);
      expect(message).not.toBe(catalog['chat.errorPart.retryable']);
      if (language === 'en-US' || language === 'zh-CN') expect(message).toBe(copy[language]);
    });
  });

  test.each(['production-apk', 'production-google-play'] as const)(
    'gates the upgrade action for a blocked model on %s',
    async (distributionChannel) => {
      jest.replaceProperty(Platform, 'OS', 'android');
      mockUseCloud.mockReturnValue({
        state: {
          phase: 'ready',
          account: null,
          plans: null,
          models: [],
          isRefreshing: false,
          distributionChannel,
          billing: { phase: 'unsupported' },
        } satisfies CloudState,
      });
      const i18n = await createTestI18n(DEFAULT_APP_LANGUAGE, englishCatalog);
      let renderer!: ReturnType<typeof create>;
      act(() => {
        renderer = create(
          <I18nextProvider i18n={i18n}>
            <AiFailureMessage
              data={{
                code: 'EXECUTION_FAILED',
                source: { layer: 'provider', code: 'cloud_subscription_required' },
                context: { providerId: CLOUD_PROVIDER_ID, modelId: 'flagship-model' },
              }}
            />
          </I18nextProvider>,
        );
      });

      const buttons = renderer.root.findAllByType('Button' as never);
      if (distributionChannel === 'production-apk') {
        expect(buttons).toHaveLength(1);
        const [upgrade] = buttons;
        expect(upgrade?.props.children).toBe('Upgrade');
        act(() => upgrade?.props.onPress());
        expect(mockOpenSubscriptionSheet).toHaveBeenCalledWith({
          source: 'chat_error',
          modelId: 'flagship-model',
        });
      } else {
        expect(buttons).toHaveLength(0);
        expect(renderer.root.findByType('MessagePartError').props.message).toBe(
          englishCatalog['cloud.planRequired'],
        );
      }
      act(() => renderer.unmount());
    },
  );

  test('offers only the usage action for exhausted paid model quota', async () => {
    mockUseCloud.mockReturnValue({
      state: { ...emptyCloud, models: [CloudModelSchema.parse({ id: 'paid', is_free: false })] },
    });
    const i18n = await createTestI18n(DEFAULT_APP_LANGUAGE, englishCatalog);
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <I18nextProvider i18n={i18n}>
          <AiFailureMessage
            data={{
              code: 'cloud_quota_exhausted',
              reasonCode: 'quota',
              context: { modelId: 'paid' },
            }}
          />
        </I18nextProvider>,
      );
    });

    const usage = renderer.root.findAllByProps({ testID: 'ai-failure-view-usage' })[0]!;
    expect(usage.props.children).toBe('View usage');
    act(() => usage.props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/settings/usage');
    expect(renderer.root.findAllByProps({ testID: 'ai-failure-upgrade' })).toHaveLength(0);
    expect(renderer.root.findAllByType('Button' as never)).toHaveLength(1);
    expect(renderer.root.findByType('MessagePartError').props.message).toBe(
      englishCatalog['chat.errorPart.message.quota'],
    );
    expect(mockPush).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
  });
  test.each([
    ['production-apk', false, 'Upgrade', 'cloud.error.freeDailyLimitUnsubscribed'],
    ['production-google-play', false, undefined, 'cloud.error.freeDailyLimit'],
    [
      'production-google-play',
      true,
      'Use subscription model',
      'cloud.error.freeDailyLimitSubscribed',
    ],
  ] as const)(
    'offers free quota recovery on %s with subscription=%s',
    async (distributionChannel, subscribed, primary, messageKey) => {
      jest.replaceProperty(Platform, 'OS', 'android');
      mockUseCloud.mockReturnValue({
        state: {
          ...emptyCloud,
          distributionChannel,
          billing: { phase: 'unsupported' },
          models: [CloudModelSchema.parse({ id: 'free', is_free: true })],
          account: {
            account: { id: 'a', status: 'active' },
            device: { id: 'd' },
            measured_at: '2026-01-01T00:00:00Z',
            quota_pools: [],
            entitlements: subscribed
              ? [
                  {
                    plan_id: 'plus',
                    is_free: false,
                    status: 'active',
                    model_ids: ['paid'],
                  },
                ]
              : [],
          },
        } satisfies CloudState,
      });
      const onSwitch = jest.fn();
      const i18n = await createTestI18n(DEFAULT_APP_LANGUAGE, englishCatalog);
      let renderer!: ReturnType<typeof create>;
      act(() => {
        renderer = create(
          <I18nextProvider i18n={i18n}>
            <AiFailureModelSwitchContext value={onSwitch}>
              <AiFailureMessage
                data={{
                  code: 'cloud_quota_exhausted',
                  reasonCode: 'quota',
                  context: { providerId: CLOUD_PROVIDER_ID, modelId: 'free' },
                }}
              />
            </AiFailureModelSwitchContext>
          </I18nextProvider>,
        );
      });
      expect(renderer.root.findByType('MessagePartError').props.message).toBe(
        englishCatalog[messageKey],
      );
      const buttons = renderer.root.findAllByType('Button' as never);
      expect(buttons.map((button) => button.props.children)).toEqual(
        primary ? [primary, 'View usage'] : ['View usage'],
      );
      if (primary) act(() => buttons[0]?.props.onPress());
      expect(onSwitch).toHaveBeenCalledTimes(subscribed ? 1 : 0);
      expect(mockOpenSubscriptionSheet).toHaveBeenCalledTimes(primary === 'Upgrade' ? 1 : 0);
      act(() => renderer.unmount());
    },
  );

  test.each([
    [false, '免费模型已达当日次数限制，请明天再试或订阅 Cherry Plus。'],
    [true, '免费模型已达当日次数限制，请明天再试或切换订阅模型。'],
  ] as const)(
    'shows localized zh-CN free quota copy for subscribed=%s',
    async (subscribed, expected) => {
      jest.replaceProperty(Platform, 'OS', 'android');
      const zhCatalog = loadLocaleCatalog('zh-CN');
      mockUseCloud.mockReturnValue({
        state: {
          ...emptyCloud,
          distributionChannel: 'production-apk',
          billing: { phase: 'unsupported' },
          models: [CloudModelSchema.parse({ id: 'free', is_free: true })],
          account: {
            account: { id: 'a', status: 'active' },
            device: { id: 'd' },
            measured_at: '2026-01-01T00:00:00Z',
            quota_pools: [],
            entitlements: subscribed
              ? [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: ['paid'] }]
              : [],
          },
        } satisfies CloudState,
      });
      const i18n = await createTestI18n('zh-CN', zhCatalog);
      let renderer!: ReturnType<typeof create>;
      act(() => {
        renderer = create(
          <I18nextProvider i18n={i18n}>
            <AiFailureMessage
              data={{
                code: 'cloud_quota_exhausted',
                reasonCode: 'quota',
                context: { providerId: CLOUD_PROVIDER_ID, modelId: 'free' },
              }}
            />
          </I18nextProvider>,
        );
      });
      expect(renderer.root.findByType('MessagePartError').props.message).toBe(expected);
      act(() => renderer.unmount());
    },
  );

  test('does not misclassify upstream provider rate-limit quota errors on a free model as the free daily limit', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockUseCloud.mockReturnValue({
      state: {
        ...emptyCloud,
        distributionChannel: 'production-apk',
        billing: { phase: 'unsupported' },
        models: [CloudModelSchema.parse({ id: 'free', is_free: true })],
      },
    });
    const i18n = await createTestI18n(DEFAULT_APP_LANGUAGE, englishCatalog);
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <I18nextProvider i18n={i18n}>
          <AiFailureMessage
            data={{
              reasonCode: 'quota',
              source: { layer: 'provider', code: 'RATE_LIMITED' },
              context: { providerId: CLOUD_PROVIDER_ID, modelId: 'free' },
            }}
          />
        </I18nextProvider>,
      );
    });
    expect(renderer.root.findByType('MessagePartError').props.message).toBe(
      englishCatalog['chat.errorPart.message.quota'],
    );
    expect(
      renderer.root.findAllByType('Button' as never).map((button) => button.props.children),
    ).toEqual(['View usage']);
    act(() => renderer.unmount());
  });

  test.each(APP_LANGUAGES.map(({ value }) => value))(
    'describes tool web_lookup_failed errors without implying the reply failed for %s',
    async (language) => {
      const catalog = loadLocaleCatalog(language);
      const i18n = await createTestI18n(language, catalog);
      let renderer!: ReturnType<typeof create>;
      act(() => {
        renderer = create(
          <I18nextProvider i18n={i18n}>
            <AiFailureMessage
              data={{
                code: 'EXECUTION_FAILED',
                reasonCode: 'unknown',
                retryable: false,
                message: 'The provider could not complete a web lookup.',
                source: { layer: 'tool', code: 'web_lookup_failed' },
              }}
            />
          </I18nextProvider>,
        );
      });
      const { title, message } = renderer.root.findByType('MessagePartError').props;
      expect(title).toBe(catalog['chat.errorPart.reason.webLookupFailed']);
      expect(message).toBe(catalog['chat.errorPart.message.webLookupFailed']);
      expect(title).not.toBe(catalog['chat.errorPart.reason.unknown']);
      expect(message).not.toBe(catalog['chat.errorPart.message']);
      if (language === 'en-US') {
        expect(title).toBe('Web lookup issue');
        expect(message).toBe('A web search or page lookup could not be completed.');
      } else {
        expect(message).not.toBe(englishCatalog['chat.errorPart.message.webLookupFailed']);
      }
      act(() => renderer.unmount());
    },
  );

  test('keeps execution-failed copy for non-tool unknown failures', async () => {
    const i18n = await createTestI18n(DEFAULT_APP_LANGUAGE, englishCatalog);
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <I18nextProvider i18n={i18n}>
          <AiFailureMessage
            data={{
              code: 'EXECUTION_FAILED',
              reasonCode: 'unknown',
              retryable: false,
              message: 'Unexpected provider error.',
              source: { layer: 'provider', code: 'web_lookup_failed' },
            }}
          />
        </I18nextProvider>,
      );
    });
    const { title, message } = renderer.root.findByType('MessagePartError').props;
    expect(title).toBe(englishCatalog['chat.errorPart.reason.unknown']);
    expect(message).toBe(englishCatalog['chat.errorPart.message']);
    act(() => renderer.unmount());
  });

  test.each([
    ['authorization', 'auth', 'chat.errorPart.reason.auth'],
    ['configuration', 'auth', 'chat.errorPart.reason.auth'],
    ['network', 'network', 'chat.errorPart.reason.network'],
    ['request', 'provider_unavailable', 'chat.errorPart.reason.providerUnavailable'],
  ] as const)(
    'shows localized provider account error copy for %s',
    async (accountReason: ProviderAccountErrorReason, reasonCode, titleKey) => {
      for (const language of [DEFAULT_APP_LANGUAGE, 'zh-CN'] as const) {
        const catalog = loadLocaleCatalog(language);
        const i18n = await createTestI18n(language, catalog);
        let renderer!: ReturnType<typeof create>;
        act(() => {
          renderer = create(
            <I18nextProvider i18n={i18n}>
              <AiFailureMessage
                data={{
                  code: 'EXECUTION_FAILED',
                  reasonCode,
                  retryable: accountReason === 'network',
                  source: {
                    layer: 'provider',
                    code: PROVIDER_ACCOUNT_ERROR_CODES[accountReason],
                    name: 'ProviderAccountError',
                  },
                }}
              />
            </I18nextProvider>,
          );
        });
        const { title, message } = renderer.root.findByType('MessagePartError').props;
        expect(title).toBe(catalog[titleKey]);
        expect(message).toBe(catalog[`settings.provider.account.errors.${accountReason}`]);
        act(() => renderer.unmount());
      }
    },
  );

  test('does not claim sign-in was cancelled when a cancelled account error reaches chat', async () => {
    const i18n = await createTestI18n(DEFAULT_APP_LANGUAGE, englishCatalog);
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <I18nextProvider i18n={i18n}>
          <AiFailureMessage
            data={{
              code: 'EXECUTION_FAILED',
              reasonCode: 'internal',
              retryable: false,
              source: {
                layer: 'provider',
                code: PROVIDER_ACCOUNT_ERROR_CODES.cancelled,
                name: 'ProviderAccountError',
              },
            }}
          />
        </I18nextProvider>,
      );
    });
    const { title, message } = renderer.root.findByType('MessagePartError').props;
    expect(title).toBe(englishCatalog['chat.errorPart.reason.internal']);
    expect(message).toBe(englishCatalog['chat.errorPart.message']);
    expect(message).not.toBe(englishCatalog['settings.provider.account.errors.cancelled']);
    act(() => renderer.unmount());
  });

  test.each([
    ['signed out on apk', 'signed_out', 'production-apk', false, true],
    ['unsubscribed on apk', 'ready', 'production-apk', false, true],
    ['active subscriber on apk', 'ready', 'production-apk', true, false],
    ['loading cloud state', 'loading', 'production-apk', false, false],
    ['error cloud state', 'error', 'production-apk', false, false],
    ['google play without ready billing', 'signed_out', 'production-google-play', false, false],
  ] as const)(
    'gates third-party quota Subscribe CTA when %s',
    async (_label, phase, distributionChannel, subscribed, shouldShow) => {
      jest.replaceProperty(Platform, 'OS', 'android');
      mockUseCloud.mockReturnValue({
        state: {
          ...emptyCloud,
          phase,
          distributionChannel,
          billing: { phase: 'unsupported' },
          account: subscribed
            ? {
                account: { id: 'a', status: 'active' },
                device: { id: 'd' },
                measured_at: '2026-01-01T00:00:00Z',
                quota_pools: [],
                entitlements: [
                  { plan_id: 'plus', is_free: false, status: 'active', model_ids: ['paid'] },
                ],
              }
            : null,
        } satisfies CloudState,
      });
      const i18n = await createTestI18n(DEFAULT_APP_LANGUAGE, englishCatalog);
      let renderer!: ReturnType<typeof create>;
      act(() => {
        renderer = create(
          <I18nextProvider i18n={i18n}>
            <AiFailureMessage
              data={{
                reasonCode: 'quota',
                context: { providerId: 'openai', modelId: 'gpt-5' },
              }}
            />
          </I18nextProvider>,
        );
      });
      const buttons = renderer.root.findAllByType('Button' as never);
      if (shouldShow) {
        expect(buttons).toHaveLength(1);
        expect(buttons[0]!.props.testID).toBe('ai-failure-provider-quota-subscribe');
        expect(buttons[0]!.props.children).toBe(englishCatalog['cloud.error.subscribeCherryAi']);
        act(() => buttons[0]!.props.onPress());
        expect(mockOpenSubscriptionSheet).toHaveBeenCalledWith({ source: 'chat_error' });
      } else {
        expect(buttons).toHaveLength(0);
        expect(mockOpenSubscriptionSheet).not.toHaveBeenCalled();
      }
      act(() => renderer.unmount());
    },
  );
});
