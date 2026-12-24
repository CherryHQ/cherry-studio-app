import type { ComposerProps } from '@cherrystudio/ui/components';
import { type ReactNode, useEffect } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentProtocolError } from '@/shared/contracts/agent';
import { FileAttachmentError } from '@/shared/contracts/fileAttachment';

import { ComposerDraft, createComposerValue } from '../../ComposerDraft';
import {
  useComposerActions,
  useComposerMeta,
  useComposerPresentationActions,
  useComposerState,
} from '../../context/ComposerProvider';
import type {
  ComposerAttachmentDraft,
  ComposerAttachmentReady,
} from '../../utils/composerAttachments';
import { ComposerAttachments } from '../ComposerAttachments';
import { ComposerSessionProvider } from '../ComposerSessionProvider';
import { ComposerSurface, useComposerSurface } from '../ComposerSurface';
import { ComposerTestProvider } from './_composerTestProvider';

type MockComposerProps = {
  canSend?: boolean;
  children?: ReactNode;
  labels?: { send: string; stop: string };
  onChangeText: (text: string) => void;
  onSend: () => Promise<void> | void;
  onStop: () => void;
  stopPlacement: ComposerProps['stopPlacement'];
  streaming: boolean;
  value: string;
};

const mockToastShow = jest.fn();
const mockAlertShow = jest.fn();
// Stable like the real providers, so handler identity reflects only the surface's own inputs.
const mockToast = { show: mockToastShow };
const mockAlert = { show: mockAlertShow };
const mockTranslate = jest.fn((key: string) => key);
const mockLoggerDebug = jest.fn();
const mockLoggerError = jest.fn();
const mockLoggerWarn = jest.fn();
let mockComposerProps: MockComposerProps | undefined;
let mockComposerActions: ReturnType<typeof useComposerActions> | undefined;
let mockComposerState: ReturnType<typeof useComposerState> | undefined;
let mockPresentationActions: ReturnType<typeof useComposerPresentationActions> | undefined;

jest.mock('react-native-reanimated', () =>
  jest.requireActual('@/frontend/components/Composer/components/__tests__/_sharedValueMock'),
);

jest.mock('@test/cherry-ui/disclosure-content', () => ({
  get DisclosureContent() {
    return jest.requireMock('@cherrystudio/ui/components').Composer.Collapsible;
  },
}));
jest.mock('@test/cherry-ui/spinner', () =>
  jest.requireActual('@test/cherry-ui').forward('Spinner'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');

  function MockComposer(props: MockComposerProps) {
    mockComposerProps = props;
    return React.createElement(View, { testID: 'mock-composer' }, props.children);
  }

  function MockCollapsible({ children, ...props }: { children?: ReactNode }) {
    return React.createElement(View, { ...props, testID: 'mock-collapsible' }, children);
  }

  return {
    AttachmentTray: jest.requireActual('@cherrystudio/ui/components').AttachmentTray,

    Composer: Object.assign(MockComposer, { Collapsible: MockCollapsible }),
    Spinner: (props: Record<string, unknown>) => React.createElement('mock-spinner', props),
    useToast: () => ({ toast: mockToast }),
    useComposerExpansion: () => null,
    useAlert: () => ({ alert: mockAlert }),
  };
});

jest.mock('@/frontend/data', () => ({ useBackendModule: () => ({}) }));

jest.mock('@/frontend/components/FileEntryPreview', () => ({ FileEntryPreview: () => null }));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockTranslate }),
}));

jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: {
    withContext: () => ({
      debug: (...args: unknown[]) => mockLoggerDebug(...args),
      error: (...args: unknown[]) => mockLoggerError(...args),
      warn: (...args: unknown[]) => mockLoggerWarn(...args),
    }),
  },
}));

describe('ComposerSurface', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockComposerProps = undefined;
    mockComposerActions = undefined;
    mockComposerState = undefined;
    mockPresentationActions = undefined;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('updates Composer.value without rendering the surface for every non-empty draft edit', async () => {
    const onSend = jest.fn(async () => {});
    render(<ComposerSurface onSend={onSend} onStop={jest.fn()} streaming={false} />, 'First');
    const { onChangeText, onSend: send } = mockComposerProps!;
    mockTranslate.mockClear();

    act(() => onChangeText('Latest'));
    expect(mockComposerProps?.value).toBe('Latest');
    expect(mockComposerProps?.onSend).toBe(send);
    expect(mockTranslate).not.toHaveBeenCalled();
    await act(async () => send());
    expect(onSend).toHaveBeenCalledWith({ attachments: [], text: 'Latest' });
    expect(mockComposerProps?.value).toBe('');
    expect(mockComposerProps?.canSend).toBe(false);
  });

  it('hands the draft back before field edits, including clearing or unchanged text', () => {
    render(
      <ComposerSurface onSend={jest.fn()} onStop={jest.fn()} streaming={false}>
        <StateProbe />
      </ComposerSurface>,
    );
    const edits = jest.fn(() => mockComposerState?.draft);
    const unsubscribe = mockComposerActions!.subscribeDraftEdits(edits);

    act(() => mockComposerActions!.setDraft('recognized words'));
    expect(edits).not.toHaveBeenCalled();
    act(() => mockComposerProps!.onChangeText(''));
    expect(edits.mock.results[0]?.value).toBe('recognized words');
    expect(mockComposerState?.draft).toBe('');
    act(() => mockComposerProps!.onChangeText(''));
    expect(edits).toHaveBeenCalledTimes(2);

    unsubscribe();
    act(() => mockComposerProps!.onChangeText('typed words'));
    expect(edits).toHaveBeenCalledTimes(2);
    expect(mockComposerState?.draft).toBe('typed words');
  });

  it('hands off dictation before an accepted send clears the draft, once per send attempt', async () => {
    const pending = deferred<void>();
    render(
      <ComposerSurface onSend={() => pending.promise} onStop={jest.fn()} streaming={false}>
        <StateProbe />
      </ComposerSurface>,
      'recognized words',
    );
    const edits = jest.fn(() => mockComposerState?.draft);
    mockComposerActions!.subscribeDraftEdits(edits);
    let firstSend!: Promise<void>;
    let secondSend!: Promise<void>;
    act(() => {
      firstSend = Promise.resolve(mockComposerProps!.onSend());
      secondSend = Promise.resolve(mockComposerProps!.onSend());
    });
    expect(edits).toHaveBeenCalledTimes(1);
    expect(edits.mock.results[0]?.value).toBe('recognized words');
    expect(mockComposerState?.draft).toBe('');
    await act(async () => {
      pending.resolve();
      await Promise.all([firstSend, secondSend]);
    });
  });

  it('accepts only one send while the current send promise is unsettled', async () => {
    const pending = deferred<void>();
    const onSend = jest.fn(() => pending.promise);
    render(<ComposerSurface onSend={onSend} onStop={jest.fn()} streaming={false} />, 'hello');

    let firstSend: Promise<void> | undefined;
    let secondSend: Promise<void> | undefined;
    act(() => {
      firstSend = Promise.resolve(mockComposerProps?.onSend());
      secondSend = Promise.resolve(mockComposerProps?.onSend());
    });

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(mockLoggerDebug).toHaveBeenCalledWith('Ignored duplicate message send');

    await act(async () => {
      pending.resolve();
      await Promise.all([firstSend, secondSend]);
    });
  });

  it.each(['accepted', 'rejected'] as const)(
    'keeps the pending send and newer draft across a surface remount (%s)',
    async (outcome) => {
      const pending = deferred<void>();
      const firstSend = jest.fn(() => pending.promise);
      const nextSend = jest.fn(async () => undefined);
      render(
        <ComposerSurface key="image-editor" onSend={firstSend} onStop={jest.fn()} streaming={false}>
          <StateProbe />
        </ComposerSurface>,
        'first draft',
      );
      let sending: Promise<void> | undefined;
      act(() => {
        sending = Promise.resolve(mockComposerProps?.onSend());
      });
      act(() => {
        renderer?.update(
          <ComposerTestProvider>
            <ComposerSurface key="workspace" onSend={nextSend} onStop={jest.fn()} streaming={false}>
              <StateProbe />
            </ComposerSurface>
          </ComposerTestProvider>,
        );
      });
      act(() => mockComposerActions?.setDraft('new draft'));

      expect(mockComposerProps?.canSend).toBe(false);
      await act(async () => mockComposerProps?.onSend());
      expect(nextSend).not.toHaveBeenCalled();
      expect(mockComposerState?.draft).toBe('new draft');

      await act(async () => {
        if (outcome === 'accepted') pending.resolve();
        else pending.reject(new Error('request rejected'));
        await sending;
      });
      const recoveredDraft = outcome === 'accepted' ? 'new draft' : 'first draft\nnew draft';
      expect(mockComposerState?.draft).toBe(recoveredDraft);
      expect(mockComposerProps?.canSend).toBe(true);
      await act(async () => mockComposerProps?.onSend());
      expect(nextSend).toHaveBeenCalledTimes(1);
      expect(nextSend).toHaveBeenCalledWith({ attachments: [], text: recoveredDraft });
      expect(firstSend).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps its actions and labels while the draft and caller handlers change', async () => {
    const onSend = jest.fn(async () => undefined);
    const onStop = jest.fn();
    render(
      <ComposerSurface onSend={jest.fn()} onStop={jest.fn()} streaming={false}>
        <StateProbe />
      </ComposerSurface>,
      'first',
    );
    const initial = mockComposerProps!;

    act(() => mockComposerActions?.setDraft('first draft'));
    act(() =>
      renderer?.update(
        <ComposerTestProvider initialDraft="first">
          <ComposerSurface onSend={onSend} onStop={onStop} streaming={false}>
            <StateProbe />
          </ComposerSurface>
        </ComposerTestProvider>,
      ),
    );
    expect(mockComposerProps?.value).toBe('first draft');
    expect(mockComposerProps?.onSend).toBe(initial.onSend);
    expect(mockComposerProps?.onStop).toBe(initial.onStop);
    expect(mockComposerProps?.labels).toBe(initial.labels);

    act(() => mockComposerProps?.onStop());
    expect(onStop).toHaveBeenCalledTimes(1);
    await act(async () => mockComposerProps?.onSend());
    expect(onSend).toHaveBeenCalledWith({ attachments: [], text: 'first draft' });
  });

  it('allows another send after the current attempt settles', async () => {
    const onSend = jest.fn(async () => undefined);
    render(
      <ComposerSurface onSend={onSend} onStop={jest.fn()} streaming={false}>
        <StateProbe />
      </ComposerSurface>,
      'first',
    );

    await act(async () => mockComposerProps?.onSend());
    act(() => mockComposerActions?.setDraft('second'));
    await act(async () => mockComposerProps?.onSend());

    expect(onSend).toHaveBeenNthCalledWith(1, { attachments: [], text: 'first' });
    expect(onSend).toHaveBeenNthCalledWith(2, { attachments: [], text: 'second' });
  });

  it('keeps the stream and stop callback live when a follow-up occupies the send slot', () => {
    render(<ComposerSurface allowFollowUp onSend={jest.fn()} onStop={jest.fn()} streaming />);
    const stop = mockComposerProps!.onStop;
    expect(mockComposerProps).toMatchObject({ streaming: true, stopPlacement: 'primary' });
    act(() => mockComposerProps!.onChangeText('Next question'));
    expect(mockComposerProps).toMatchObject({
      streaming: true,
      stopPlacement: 'beside-send',
      canSend: true,
      onStop: stop,
    });
    act(() => mockComposerProps!.onChangeText('  '));
    expect(mockComposerProps).toMatchObject({
      streaming: true,
      stopPlacement: 'primary',
      canSend: false,
      onStop: stop,
    });
  });

  it.each([
    {
      reason: 'pending interaction',
      allowFollowUp: true,
      canSend: false,
      stopPlacement: 'beside-send',
    },
    {
      reason: 'follow-ups unavailable',
      allowFollowUp: false,
      canSend: true,
      stopPlacement: 'primary',
    },
  ])(
    'keeps edits and ignores Return during a stream with $reason',
    async ({ allowFollowUp, canSend, stopPlacement }) => {
      const onSend = jest.fn();
      const onStop = jest.fn();
      let returnSubmit: ReturnType<typeof useComposerSurface>['submit'] | undefined;
      function ReturnSubmitProbe() {
        const { submit } = useComposerSurface();
        useEffect(() => {
          returnSubmit = submit;
        }, [submit]);
        return null;
      }
      render(
        <ComposerSurface
          allowFollowUp={allowFollowUp}
          canSend={canSend}
          onSend={onSend}
          onStop={onStop}
          streaming
        >
          <ReturnSubmitProbe />
        </ComposerSurface>,
        'A draft',
      );
      act(() => mockComposerProps!.onChangeText('Updated draft'));
      expect(mockComposerProps).toMatchObject({ canSend, streaming: true, stopPlacement });
      await act(async () => returnSubmit!('Updated draft'));
      expect(onSend).not.toHaveBeenCalled();
      expect(onStop).not.toHaveBeenCalled();
      expect(mockComposerProps?.value).toBe('Updated draft');
      act(() => mockComposerProps!.onStop());
      expect(onStop).toHaveBeenCalledTimes(1);
    },
  );

  it('restores a rejected send and its feedback only in the originating conversation', async () => {
    const attachment = readyAttachment();
    const a = new ComposerDraft('Read the PDF', [attachment]);
    const b = new ComposerDraft('B only');
    const admission = deferred<void>();
    const onSend = jest.fn(() => admission.promise);
    const tree = (id: string, buffer: ComposerDraft) => (
      <ComposerSessionProvider key={id} workspaceSessionId={id} draftStore={buffer}>
        <ComposerSurface onSend={onSend} onStop={jest.fn()} streaming={false}>
          <StateProbe />
        </ComposerSurface>
      </ComposerSessionProvider>
    );
    act(() => {
      renderer = create(tree('A', a));
    });
    let sending!: Promise<void>;
    act(() => {
      sending = Promise.resolve(mockComposerProps!.onSend());
    });
    act(() => mockComposerActions!.setDraft('Later note'));
    act(() => renderer!.update(tree('B', b)));
    await act(async () => {
      admission.reject(new Error('PDF preparation failed'));
      await sending;
    });
    expect(mockComposerState?.draft).toBe('B only');
    expect(mockComposerState?.attachments).toEqual([]);
    expect(mockToastShow).not.toHaveBeenCalled();
    act(() => renderer!.update(tree('A', a)));
    expect(mockComposerState?.draft).toBe('Read the PDF\nLater note');
    expect(mockComposerState?.attachments).toEqual([attachment]);
    expect(mockToastShow).toHaveBeenCalledTimes(1);
    expect(mockComposerProps!.canSend).toBe(true);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('reports a deferred failure on focus without re-rendering the composer or field', () => {
    const buffer = new ComposerDraft('Unsent message');
    const focusSource = createComposerValue(true);
    const readMeta = jest.fn();
    function FieldProbe() {
      readMeta(useComposerMeta());
      return null;
    }
    act(() => {
      renderer = create(
        <ComposerSessionProvider
          workspaceSessionId="session"
          draftStore={buffer}
          focusSource={focusSource}
        >
          <ComposerSurface onSend={jest.fn()} onStop={jest.fn()} streaming={false}>
            <FieldProbe />
          </ComposerSurface>
        </ComposerSessionProvider>,
      );
    });
    const initial = mockComposerProps;
    act(() => focusSource.set(false));
    act(() => buffer.failedSend.set({ attemptId: 1, error: new Error('Send failed') }));
    expect(mockToastShow).not.toHaveBeenCalled();

    act(() => focusSource.set(true));
    expect(mockToastShow).toHaveBeenCalledTimes(1);
    expect(buffer.failedSend.get()).toBeUndefined();
    expect(mockComposerProps).toBe(initial);
    expect(readMeta).toHaveBeenCalledTimes(1);
  });

  it('restores the exact draft and attachments once when sending fails', async () => {
    const attachment = readyAttachment();
    const onSend = jest.fn(async () => {
      throw new Error('request was not accepted');
    });
    render(
      <ComposerSurface onSend={onSend} onStop={jest.fn()} streaming={false}>
        <StateProbe />
      </ComposerSurface>,
      '  hello  ',
      [attachment],
    );

    await act(async () => mockComposerProps?.onSend());

    expect(onSend).toHaveBeenCalledWith({ attachments: [attachment], text: 'hello' });
    expect(mockComposerState).toEqual({
      attachments: [attachment],
      draft: '  hello  ',
      isSubmitting: false,
    });
    expect(mockToastShow).toHaveBeenCalledTimes(1);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'chat.input.sendFailed',
      variant: 'danger',
    });
  });

  it.each([
    ['document-empty', new FileAttachmentError({ code: 'document-empty', name: 'scan.pdf' })],
    [
      'model-unsupported',
      new AgentProtocolError({
        code: 'CAPABILITY_UNSUPPORTED',
        message: 'The selected model cannot use the attached file.',
        retryable: false,
        attachmentIssue: { code: 'model-unsupported', name: 'scan.pdf' },
      }),
    ],
  ])(
    'explains %s once and preserves content typed while send was pending',
    async (issue, error) => {
      const pending = deferred<void>();
      const original = readyAttachment();
      const added = readyAttachment({
        id: 'file:new',
        name: 'new.pdf',
        fileEntryId: '00000000-0000-7000-8000-000000000039',
      });
      render(
        <ComposerSurface onSend={() => pending.promise} onStop={jest.fn()} streaming={false}>
          <StateProbe />
        </ComposerSurface>,
        'original',
        [original],
      );
      let send: Promise<void> | undefined;
      act(() => {
        send = Promise.resolve(mockComposerProps?.onSend());
      });
      act(() => {
        mockComposerActions?.setDraft('new text');
        mockComposerActions?.addAttachments([added]);
      });
      await act(async () => {
        pending.reject(error);
        await send;
      });
      expect(mockComposerState).toEqual({
        draft: 'original\nnew text',
        attachments: [added, original],
        isSubmitting: false,
      });
      expect(mockAlertShow).toHaveBeenCalledTimes(1);
      expect(mockAlertShow).toHaveBeenCalledWith({
        title: 'attachments.sendRejected',
        description: `scan.pdf\n\nattachments.issue.${issue}\n\nattachments.draftKept`,
      });
      expect(mockToastShow).not.toHaveBeenCalled();
    },
  );

  it('uses caller-owned action and failure labels', async () => {
    const onSend = jest.fn(async () => {
      throw new Error('generation failed');
    });
    render(
      <ComposerSurface
        labels={{ send: 'Generate image', sendFailed: 'Image failed', stop: 'Stop generating' }}
        onSend={onSend}
        onStop={jest.fn()}
        streaming={false}
      />,
      'paint',
    );

    expect(mockComposerProps?.labels).toEqual({
      send: 'Generate image',
      stop: 'Stop generating',
    });

    await act(async () => mockComposerProps?.onSend());

    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'Image failed',
      variant: 'danger',
    });
  });

  it('unmounts the attachment row after a successful send clears it', async () => {
    const attachment = readyAttachment();
    const onSend = jest.fn(async () => undefined);
    render(
      <ComposerSurface onSend={onSend} onStop={jest.fn()} streaming={false}>
        <ComposerAttachments />
        <StateProbe />
      </ComposerSurface>,
      '',
      [attachment],
    );

    expect(renderer?.root.findAllByProps({ testID: 'mock-collapsible' }).length).toBeGreaterThan(0);

    await act(async () => mockComposerProps?.onSend());

    expect(onSend).toHaveBeenCalledWith({ attachments: [attachment], text: '' });
    expect(mockComposerState?.attachments).toEqual([]);
    expect(renderer?.root.findAllByProps({ testID: 'mock-collapsible' })).toHaveLength(0);
  });

  it.each([false, true])(
    'blocks sending until an attachment is ready (streaming %s)',
    (streaming) => {
      const importingAttachment: ComposerAttachmentDraft = {
        id: 'file:uploading',
        kind: 'file',
        mediaType: 'application/pdf',
        name: 'uploading.pdf',
        status: 'importing',
        uri: 'file:///source/uploading.pdf',
      };
      render(
        <ComposerSurface
          allowFollowUp
          onSend={jest.fn(async () => undefined)}
          onStop={jest.fn()}
          streaming={streaming}
        >
          <ComposerAttachments />
          <StateProbe />
        </ComposerSurface>,
        streaming ? '' : 'send later',
        [importingAttachment],
      );

      expect(renderer?.root.findAllByType('mock-spinner')).toHaveLength(1);
      expect(renderer?.root.findByType('mock-spinner').props).toMatchObject({
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants',
        size: 'sm',
      });
      expect(
        renderer?.root.findAllByType(Text).some((node) => node.props.children === 'uploading.pdf'),
      ).toBe(true);
      expect(mockComposerProps?.canSend).toBe(false);
      if (streaming) expect(mockComposerProps?.stopPlacement).toBe('beside-send');

      act(() => {
        mockComposerActions?.setAttachments([
          readyAttachment({
            id: importingAttachment.id,
            name: importingAttachment.name,
          }),
        ]);
      });

      expect(renderer?.root.findAllByType('mock-spinner')).toHaveLength(0);
      expect(mockComposerProps?.canSend).toBe(true);
    },
  );

  it('fails closed if an unready attachment reaches the imperative send boundary', async () => {
    const onSend = jest.fn(async () => undefined);
    const importingAttachment: ComposerAttachmentDraft = {
      id: 'file:uploading',
      kind: 'file',
      mediaType: 'application/pdf',
      name: 'uploading.pdf',
      status: 'importing',
      uri: 'file:///source/uploading.pdf',
    };
    render(<ComposerSurface onSend={onSend} onStop={jest.fn()} streaming={false} />, 'send later', [
      importingAttachment,
    ]);

    await act(async () => mockComposerProps?.onSend());

    expect(onSend).not.toHaveBeenCalled();
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'chat.input.sendFailed',
      variant: 'danger',
    });
  });

  it('retains the draft until confirmed admission and preserves newer edits or rejected drafts', async () => {
    const pending = deferred<void>();
    const onSend = jest.fn(() => pending.promise);
    render(
      <ComposerSurface sendPolicy="confirmed" onSend={onSend} onStop={jest.fn()} streaming={false}>
        <StateProbe />
      </ComposerSurface>,
      'hello',
    );

    let sendPromise!: Promise<void>;
    act(() => {
      sendPromise = Promise.resolve(mockComposerProps?.onSend());
    });
    expect(mockComposerState?.draft).toBe('hello');

    await act(async () => {
      pending.resolve();
      await sendPromise;
    });
    expect(mockComposerState?.draft).toBe('');

    const rejected = deferred<void>();
    const failingSend = jest.fn(() => rejected.promise);
    render(
      <ComposerSurface
        sendPolicy="confirmed"
        onSend={failingSend}
        onStop={jest.fn()}
        streaming={false}
      >
        <StateProbe />
      </ComposerSurface>,
      'keep me',
    );
    let failedPromise!: Promise<void>;
    act(() => {
      failedPromise = Promise.resolve(mockComposerProps?.onSend());
    });
    await act(async () => {
      rejected.reject(new Error('network timeout'));
      await failedPromise;
    });
    expect(mockComposerState?.draft).toBe('keep me');
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'chat.input.sendFailed',
      variant: 'danger',
    });
  });

  it('dismisses the focused input on send by default and leaves it open when disabled', async () => {
    const blur = jest.fn();

    const defaultOnSend = jest.fn(async () => undefined);
    render(
      <ComposerSurface onSend={defaultOnSend} onStop={jest.fn()} streaming={false}>
        <StateProbe />
      </ComposerSurface>,
      'hello',
    );
    act(() => mockPresentationActions?.setFocusedInput({ blur }));
    await act(async () => mockComposerProps?.onSend());
    expect(blur).toHaveBeenCalledTimes(1);
    expect(defaultOnSend).toHaveBeenCalledWith({ attachments: [], text: 'hello' });
    expect(mockComposerState?.draft).toBe('');

    act(() => renderer?.unmount());
    renderer = undefined;
    blur.mockClear();

    const retainedOnSend = jest.fn(async () => undefined);
    render(
      <ComposerSurface
        dismissKeyboardOnSend={false}
        onSend={retainedOnSend}
        onStop={jest.fn()}
        streaming={false}
      >
        <StateProbe />
      </ComposerSurface>,
      'follow-up',
    );
    act(() => mockPresentationActions?.setFocusedInput({ blur }));
    await act(async () => mockComposerProps?.onSend());
    expect(blur).not.toHaveBeenCalled();
    expect(retainedOnSend).toHaveBeenCalledWith({ attachments: [], text: 'follow-up' });
    expect(mockComposerState?.draft).toBe('');
  });

  it('freezes Composer.value while occluded and flushes the latest draft once revealed', () => {
    const onSend = jest.fn(async () => {});
    const onStop = jest.fn();
    function Harness({ occluded }: { occluded: boolean }) {
      return (
        <ComposerTestProvider initialDraft="initial">
          <ComposerSurface occluded={occluded} onSend={onSend} onStop={onStop} streaming={false} />
          <StateProbe />
        </ComposerTestProvider>
      );
    }

    act(() => {
      renderer = create(<Harness occluded={false} />);
    });
    expect(mockComposerProps?.value).toBe('initial');

    act(() => {
      renderer?.update(<Harness occluded />);
    });
    const renderBaseline = mockComposerProps;

    act(() => {
      mockComposerActions?.setDraft('intermediate');
      mockComposerActions?.setDraft('final live caption');
    });
    expect(mockComposerProps).toBe(renderBaseline);
    expect(mockComposerProps?.value).toBe('initial');

    act(() => {
      renderer?.update(<Harness occluded={false} />);
    });
    expect(mockComposerProps?.value).toBe('final live caption');
  });

  function render(
    children: ReactNode,
    initialDraft = '',
    initialAttachments: readonly ComposerAttachmentDraft[] = [],
  ) {
    act(() => {
      renderer = create(
        <ComposerTestProvider initialAttachments={initialAttachments} initialDraft={initialDraft}>
          {children}
        </ComposerTestProvider>,
      );
    });
  }
});

function StateProbe() {
  const composerActions = useComposerActions();
  const composerState = useComposerState();
  const presentationActions = useComposerPresentationActions();

  useEffect(() => {
    mockComposerActions = composerActions;
    mockComposerState = composerState;
    mockPresentationActions = presentationActions;
  }, [composerActions, composerState, presentationActions]);

  return null;
}

function readyAttachment(
  overrides: Partial<ComposerAttachmentReady> = {},
): ComposerAttachmentReady {
  return {
    fileEntryId: '00000000-0000-7000-8000-000000000001',
    id: 'file:ready',
    kind: 'file',
    mediaType: 'application/pdf',
    name: 'ready.pdf',
    status: 'ready',
    uri: 'file:///managed/ready.pdf',
    ...overrides,
  };
}

function deferred<TValue>() {
  let resolve!: (value: TValue) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<TValue>((resolvePromise, rejectPromise) => {
    reject = rejectPromise;
    resolve = resolvePromise;
  });

  return { promise, resolve, reject };
}
