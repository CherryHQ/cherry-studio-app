import type { AssistantMessage, Model } from '@earendil-works/pi-ai';
import {
  ROOT_CONVERSATION_ID,
  type EntryRecord,
  type SubmissionRecord,
} from '@earendil-works/pi-durable';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { act, create } from 'react-test-renderer';

import { toAgentErrorView } from '@/backend/ai/agent/host/runtimeProjection';
import { projectPiTurn } from '@/backend/ai/agent/runtime/pi/piDurableProjection';
import { piDurableSetupError } from '@/backend/ai/agent/runtime/pi/piDurableStream';
import { CloudGatewayRequestError } from '@/backend/services/cloud/cloudGatewayError';
import { AiFailureMessage } from '@/frontend/components/AiFailure';
import { loadLocaleCatalog } from '@/frontend/i18n/resources';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';

jest.mock('@/frontend/data', () => ({ useQuery: () => ({ data: [] }) }));
jest.mock('@/frontend/components/MessageDetail', () => ({ MessageDetailText: () => null }));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return { MessagePart: { Error: (props: object) => createElement('MessagePartError', props) } };
});

test.each(['en-US', 'zh-CN'] as const)(
  'shows localized AMD denial guidance for a manually retryable turn in %s',
  async (language) => {
    const model: Model<'openai-completions'> = {
      api: 'openai-completions',
      provider: CLOUD_PROVIDER_ID,
      id: 'amd/free-model',
      name: 'AMD model',
      baseUrl: 'https://cloud.example/v1',
      contextWindow: 4096,
      maxTokens: 64,
      input: ['text'],
      reasoning: false,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    const gatewayError = new CloudGatewayRequestError(403, 'AMD_ACCESS_DENIED', 'request-id');
    const messages: AssistantMessage[] = [];
    for await (const event of piDurableSetupError(model, gatewayError, [])) {
      if (event.type === 'error') messages.push(event.error);
    }
    expect(messages).toHaveLength(1);

    const turn = projectPiTurn({
      lane: { sessionId: 'session', slot: 0 },
      metadata: {
        kind: 'cherry.input',
        version: 1,
        requestId: 'request',
        turnId: 'turn',
        userMessageId: 'user',
        assistantMessageId: 'assistant',
        createdAt: 1_000,
        metadata: {},
        tools: [],
      },
      record: {
        id: 1 as SubmissionRecord['id'],
        conversationId: ROOT_CONVERSATION_ID,
        type: 'input',
        status: 'unanswered',
        reason: 'model_error',
        entry: 1 as EntryRecord['id'],
      },
      entries: [
        {
          id: 2 as EntryRecord['id'],
          conversationId: ROOT_CONVERSATION_ID,
          kind: 'pi.assistant',
          model: messages,
        },
      ],
    });
    expect(turn.status).toBe('failed');
    const { failure, ...error } = toAgentErrorView(turn.error!);
    expect(error.retryable).toBe(true);
    expect(failure).toMatchObject({
      reasonCode: 'permission',
      source: { layer: 'provider', code: 'AMD_ACCESS_DENIED' },
      context: { statusCode: 403 },
    });

    const catalog = loadLocaleCatalog(language);
    const i18n = createInstance();
    await i18n.init({
      lng: language,
      fallbackLng: false,
      keySeparator: false,
      resources: { [language]: { translation: catalog } },
    });
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <I18nextProvider i18n={i18n}>
          <AiFailureMessage data={{ ...error, ...failure }} />
        </I18nextProvider>,
      );
    });
    const { title, message } = renderer.root.findByType('MessagePartError').props;
    act(() => renderer.unmount());

    expect(title).toBe(catalog['chat.errorPart.reason.permission']);
    expect(message).toBe(catalog['cloud.amd.accessDenied']);
    expect(message).not.toBe(catalog['chat.errorPart.retryable']);
  },
);
