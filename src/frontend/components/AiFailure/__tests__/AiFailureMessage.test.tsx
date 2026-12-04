import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { act, create } from 'react-test-renderer';

import { loadLocaleCatalog } from '@/frontend/i18n/resources';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { APP_LANGUAGES, DEFAULT_APP_LANGUAGE } from '@/shared/utils/languages';

import { AiFailureMessage } from '../AiFailureMessage';

const mockPush = jest.fn();
const mockOpenSubscriptionSheet = jest.fn();

jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('@/frontend/appShell/cloud/subscriptionSheetStore', () => ({
  openSubscriptionSheet: (...args: unknown[]) => mockOpenSubscriptionSheet(...args),
}));
jest.mock('@/frontend/data', () => ({ useQuery: () => ({ data: [] }) }));
jest.mock('@/frontend/components/MessageDetail', () => ({ MessageDetailText: () => null }));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Button: (props: object) => createElement('Button', props),
    MessagePart: { Error: (props: object) => createElement('MessagePartError', props) },
  };
});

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
  beforeEach(() => jest.clearAllMocks());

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

  test('offers to upgrade for the blocked cloud model or open model settings', async () => {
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

    const upgrade = renderer.root.findAllByProps({ testID: 'ai-failure-upgrade' })[0]!;
    expect(upgrade.props.children).toBe('Upgrade');
    act(() => upgrade.props.onPress());
    expect(mockOpenSubscriptionSheet).toHaveBeenCalledWith({
      source: 'chat_error',
      modelId: 'flagship-model',
    });
    const switchModel = renderer.root.findAllByProps({ testID: 'ai-failure-switch-model' })[0]!;
    act(() => switchModel.props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/settings/model');
    act(() => renderer.unmount());
  });

  test('offers to view exhausted cloud quota or use the supplied switch-model action', async () => {
    const i18n = await createTestI18n(DEFAULT_APP_LANGUAGE, englishCatalog);
    const onSwitchModel = jest.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <I18nextProvider i18n={i18n}>
          <AiFailureMessage
            data={{ code: 'cloud_quota_exhausted', reasonCode: 'quota' }}
            onSwitchModel={onSwitchModel}
          />
        </I18nextProvider>,
      );
    });

    const usage = renderer.root.findAllByProps({ testID: 'ai-failure-view-usage' })[0]!;
    expect(usage.props.children).toBe('View usage');
    act(() => usage.props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/settings/usage');
    expect(renderer.root.findAllByProps({ testID: 'ai-failure-upgrade' })).toHaveLength(0);
    const switchModel = renderer.root.findAllByProps({ testID: 'ai-failure-switch-model' })[0]!;
    act(() => switchModel.props.onPress());
    expect(onSwitchModel).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
  });
});
