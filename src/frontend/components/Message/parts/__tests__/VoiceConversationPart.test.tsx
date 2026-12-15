import * as Clipboard from 'expo-clipboard';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { VoiceConversationPart } from '../VoiceConversationPart';

const mockCardRender = jest.fn();
const mockToast = jest.fn();

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => undefined) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => {
  const mockReact = require('react') as typeof import('react');
  return {
    useToast: () => ({ toast: { show: mockToast } }),
    RealtimeVoice: {
      TranscriptCard: (props: Record<string, unknown>) => {
        mockCardRender(props);
        return mockReact.createElement('TranscriptCard', props);
      },
    },
  };
});

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

test('renders post-call voice transcript summary card with duration, model metadata, preview, and clipboard copy', async () => {
  act(() => {
    renderer = create(
      <VoiceConversationPart
        part={{
          type: 'data-voice-conversation',
          data: {
            durationMs: 84_000,
            modelName: 'GPT Realtime',
            turns: [
              { id: 'u1', role: 'user', text: 'Summarize the project' },
              {
                id: 'a1',
                role: 'assistant',
                text: 'Sure, checking the repository now.',
                interrupted: true,
              },
            ],
          },
        }}
      />,
    );
  });

  expect(mockCardRender).toHaveBeenCalledWith(
    expect.objectContaining({
      title: 'voice.realtime.transcript',
      metadata: '1m 24s · GPT Realtime',
      preview: 'Sure, checking the repository now.',
      turns: [
        { id: 'u1', role: 'user', text: 'Summarize the project' },
        {
          id: 'a1',
          role: 'assistant',
          text: 'Sure, checking the repository now.',
          interrupted: true,
        },
      ],
    }),
  );

  const props = mockCardRender.mock.calls[0]?.[0] as { onCopy: (text: string) => void };
  await act(async () => {
    props.onCopy('voice.realtime.you: Summarize the project');
  });
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
    'voice.realtime.you: Summarize the project',
  );
});
