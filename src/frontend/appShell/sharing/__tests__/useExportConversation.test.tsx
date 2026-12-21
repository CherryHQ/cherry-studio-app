import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ConversationRef, TranscriptSnapshot } from '@/frontend/appShell/conversation';

import { ConversationExportError } from '../conversationMarkdown';
import { useExportConversation } from '../useExportConversation';

const mockReadTranscript = jest.fn<Promise<TranscriptSnapshot>, [ConversationRef, AbortSignal]>();
const mockShareTextFile = jest.fn();
const mockToastShow = jest.fn();

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));
jest.mock('../../conversation', () => ({
  useConversationSource: () => ({
    catalog: {
      readTranscript: mockReadTranscript,
    },
  }),
}));
jest.mock('../../fileExport', () => ({
  shareTextFile: (build: () => Promise<unknown>, signal: AbortSignal) =>
    mockShareTextFile(build, signal),
}));

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useExportConversation', () => {
  const localRef: ConversationRef = { source: { kind: 'local' }, sessionId: 'session-1' };
  let exporter!: ReturnType<typeof useExportConversation>;
  let renderer: ReactTestRenderer;

  function Probe({ conversation }: { conversation: ConversationRef }) {
    exporter = useExportConversation(conversation);
    return null;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockShareTextFile.mockImplementation(async (build: () => Promise<unknown>) => build());
    mockReadTranscript.mockResolvedValue({
      title: 'Test Chat',
      assistantName: 'Assistant',
      messages: [
        {
          id: 'm1',
          role: 'user',
          status: 'success',
          parts: [{ id: 'p1', type: 'text', text: 'Hello', state: 'done' }],
          createdAt: '2026-09-14T00:00:00.000Z',
          stats: null,
        },
      ],
    });
    act(() => {
      renderer = create(<Probe conversation={localRef} />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('exports markdown transcript for local sessions and resets isExporting', async () => {
    expect(exporter.canExport).toBe(true);
    await act(async () => exporter.exportConversation());

    expect(mockShareTextFile).toHaveBeenCalledTimes(1);
    expect(mockReadTranscript).toHaveBeenCalledWith(localRef, expect.any(Object));
    expect(exporter.isExporting).toBe(false);
    expect(mockToastShow).not.toHaveBeenCalled();
  });

  it('projects local interactive answers before handing Markdown to the file writer', async () => {
    mockReadTranscript.mockResolvedValueOnce({
      messages: [
        {
          id: 'm2',
          role: 'assistant',
          status: 'success',
          parts: [
            {
              id: 'p2',
              type: 'text',
              text: '~~~openui-lang\nroot = Card("",[Metric("Day rate",90)])\n~~~',
              state: 'done',
            },
          ],
          createdAt: '2026-09-14T00:00:00.000Z',
          stats: null,
        },
      ],
    });
    await act(async () => exporter.exportConversation());
    const file = await mockShareTextFile.mock.results[0].value;
    expect(file.text).toContain('Day rate · 90');
    expect(file.text).not.toContain('openui-lang');
  });

  it('maps ConversationExportError codes and generic failures to localized danger toasts', async () => {
    mockShareTextFile.mockRejectedValueOnce(new ConversationExportError('empty'));
    await act(async () => exporter.exportConversation());
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'session.export.empty',
      variant: 'danger',
    });

    mockShareTextFile.mockRejectedValueOnce(new ConversationExportError('unsettled'));
    await act(async () => exporter.exportConversation());
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'session.export.unsettled',
      variant: 'danger',
    });

    mockShareTextFile.mockRejectedValueOnce(new Error('disk full'));
    await act(async () => exporter.exportConversation());
    expect(mockToastShow).toHaveBeenLastCalledWith({
      label: 'session.export.failed',
      variant: 'danger',
    });
  });

  it('cancels stale export when switching sessionId and does not let stale settlement clear active export', async () => {
    const first = createDeferred<TranscriptSnapshot>();
    const second = createDeferred<TranscriptSnapshot>();
    let firstSignal!: AbortSignal;

    mockReadTranscript
      .mockImplementationOnce((_ref, signal) => {
        firstSignal = signal;
        return first.promise;
      })
      .mockImplementationOnce(() => second.promise);

    let firstExport!: Promise<void>;
    act(() => {
      firstExport = exporter.exportConversation();
    });
    expect(exporter.isExporting).toBe(true);

    act(() => {
      renderer.update(
        <Probe conversation={{ source: { kind: 'local' }, sessionId: 'session-2' }} />,
      );
    });
    expect(firstSignal.aborted).toBe(true);
    expect(exporter.isExporting).toBe(false);

    let secondExport!: Promise<void>;
    act(() => {
      secondExport = exporter.exportConversation();
    });
    expect(exporter.isExporting).toBe(true);

    await act(async () => {
      first.reject(new Error('stale failure'));
      await firstExport;
    });
    expect(mockToastShow).not.toHaveBeenCalled();
    expect(exporter.isExporting).toBe(true);

    await act(async () => {
      second.resolve({
        title: 'Session 2',
        assistantName: 'Assistant',
        messages: [
          {
            id: 'm2',
            role: 'user',
            status: 'success',
            parts: [{ id: 'p2', type: 'text', text: 'Hi', state: 'done' }],
            createdAt: '2026-09-14T00:00:00.000Z',
            stats: null,
          },
        ],
      });
      await secondExport;
    });
    expect(exporter.isExporting).toBe(false);
  });
});
