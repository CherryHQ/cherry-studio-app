import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { loadLocaleCatalog } from '@/frontend/i18n/resources';
import { CLOUD_PROVIDER_ID, CloudModelSchema, type CloudState } from '@/shared/contracts/cloud';
import { APP_LANGUAGES, DEFAULT_APP_LANGUAGE } from '@/shared/utils/languages';

import type { AiFailureData } from '../aiFailureDetail';
import {
  AiFailureMessage,
  AiFailureModelSwitchContext,
  type AiFailureRecovery,
  AiFailureRecoveryContext,
} from '../AiFailureMessage';

const mockPush = jest.fn();
const mockOpenSubscriptionSheet = jest.fn();
const mockUseCloud = jest.fn();
const mockToastShow = jest.fn();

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
    useToast: () => ({ toast: { show: mockToastShow } }),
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

const rejectedRequest: AiFailureData = {
  code: 'EXECUTION_FAILED',
  reasonCode: 'unknown',
  source: { layer: 'provider', code: 'invalid_request_error' },
  context: { statusCode: 400, providerId: 'deepseek' },
};

async function renderFailure(data: AiFailureData, recovery?: AiFailureRecovery) {
  const i18n = await createTestI18n(DEFAULT_APP_LANGUAGE, englishCatalog);
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <I18nextProvider i18n={i18n}>
        <AiFailureRecoveryContext value={recovery}>
          <AiFailureMessage data={data} />
        </AiFailureRecoveryContext>
      </I18nextProvider>,
    );
  });
  return renderer;
}

describe('AiFailureMessage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseCloud.mockReturnValue({ state: emptyCloud });
  });
  afterEach(() => jest.restoreAllMocks());

  test('offers compaction and a new chat for a provider-rejected request', async () => {
    const onCompact = jest.fn(async () => 'compacted');
    const onNewChat = jest.fn();
    const renderer = await renderFailure(rejectedRequest, {
      canCompact: true,
      onCompact,
      onNewChat,
    });
    try {
      const [compact, newChat] = renderer.root.findAllByType('Button' as never);
      expect(renderer.root.findByType('MessagePartError').props.title).toBe(
        englishCatalog['chat.errorPart.reason.requestRejected'],
      );
      expect(compact?.props).toMatchObject({
        children: 'Compact context',
        shape: 'pill',
        size: 'xs',
      });
      expect(newChat?.props).toMatchObject({ children: 'New chat', shape: 'pill', size: 'xs' });
      await act(async () => {
        compact?.props.onPress();
      });
      act(() => newChat?.props.onPress());
      expect(onCompact).toHaveBeenCalledWith();
      expect(onCompact).toHaveBeenCalledTimes(1);
      expect(mockToastShow).toHaveBeenCalledWith({
        label: englishCatalog['chat.compaction.compacted_plain'],
        variant: 'success',
      });
      expect(onNewChat).toHaveBeenCalledTimes(1);
    } finally {
      act(() => renderer.unmount());
    }
  });

  test('keeps new chat available when the context-length error cannot be compacted', async () => {
    const renderer = await renderFailure(
      { reasonCode: 'context_length' },
      { canCompact: false, onCompact: jest.fn(), onNewChat: jest.fn() },
    );
    expect(
      renderer.root.findAllByType('Button' as never).map((button) => button.props.children),
    ).toEqual(['New chat']);
    act(() => renderer.unmount());
  });

  test('disables compaction while it is pending and makes it available again on failure', async () => {
    let rejectCompaction!: (error: Error) => void;
    const result = new Promise<never>((_, reject) => {
      rejectCompaction = reject;
    });
    const onCompact = jest.fn(() => result);
    const renderer = await renderFailure(
      { reasonCode: 'context_length' },
      { canCompact: true, onCompact },
    );
    try {
      const compact = renderer.root.findByType('Button' as never);
      act(() => {
        compact.props.onPress();
        compact.props.onPress();
      });
      expect(onCompact).toHaveBeenCalledTimes(1);
      expect(compact.props).toMatchObject({ disabled: true, loading: true });
      await act(async () => {
        rejectCompaction(new Error('Compaction failed'));
      });
      expect(mockToastShow).toHaveBeenCalledWith({
        label: englishCatalog['chat.compaction.failed'],
        variant: 'danger',
      });
      expect(compact.props).toMatchObject({ disabled: false, loading: false });
    } finally {
      act(() => renderer.unmount());
    }
  });

  test.each<[string, AiFailureData, string[]]>([
    ['an unrelated failure', { reasonCode: 'auth' }, []],
    [
      'a cloud failure',
      { code: 'cloud_quota_exhausted', reasonCode: 'context_length' },
      ['View usage'],
    ],
  ])('omits local recovery for %s', async (_, data, labels) => {
    const renderer = await renderFailure(data, {
      canCompact: true,
      onCompact: jest.fn(),
      onNewChat: jest.fn(),
    });
    const buttons = renderer.root.findAllByType('Button' as never);
    expect(buttons.map((button) => button.props.children)).toEqual(labels);
    act(() => renderer.unmount());
  });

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
    ['production-apk', false, 'Upgrade'],
    ['production-google-play', false, undefined],
    ['production-google-play', true, 'Use subscription model'],
  ] as const)(
    'offers free quota recovery on %s with subscription=%s',
    async (distributionChannel, subscribed, primary) => {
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
        englishCatalog['cloud.error.freeDailyLimit'],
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
});
