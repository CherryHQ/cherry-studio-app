import { createRef, type Ref, useImperativeHandle } from 'react';
import { act, create } from 'react-test-renderer';

import { ComposerTestProvider } from '@/frontend/components/Composer/components/__tests__/_composerTestProvider';
import { ComposerSessionProvider } from '@/frontend/components/Composer/components/ComposerSessionProvider';
import { ComposerSurface } from '@/frontend/components/Composer/components/ComposerSurface';
import { ComposerDraft } from '@/frontend/components/Composer/ComposerDraft';
import {
  useComposerActions,
  useComposerMeta,
  useComposerState,
} from '@/frontend/components/Composer/context/ComposerProvider';
import {
  createReadyAttachmentDraft,
  type ComposerAttachmentReady,
} from '@/frontend/components/Composer/utils/composerAttachments';
import { AgentProtocolError } from '@/shared/contracts/agent';
import { FileEntrySchema } from '@/shared/data/types/file';

import {
  ChatEditingProvider,
  type ChatEditingTarget,
  useChatEditing,
} from '../../../../context/ChatEditingProvider';
import { useChatEditDraft } from '../useChatEditDraft';
jest.mock('react-native-reanimated', () =>
  jest.requireActual('@/frontend/components/Composer/components/__tests__/_sharedValueMock'),
);

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@cherrystudio/ui/components', () => ({
  Composer: (props: object) => jest.requireActual('react').createElement('Composer', props),
  useAlert: () => ({ alert: { show: jest.fn() } }),
  useComposerExpansion: () => null,
  useToast: () => ({ toast: { show: mockToastShow } }),
}));

jest.mock('@/frontend/data', () => ({ useBackendModule: () => ({}) }));

const mockFocus = jest.fn();
const mockToastShow = jest.fn();

const attachment = createReadyAttachmentDraft(
  {
    entry: FileEntrySchema.parse({
      id: '00000000-0000-7000-8000-000000000001',
      filename: 'report.docx',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      size: 10,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 1,
    }),
    uri: 'file:///managed/report.docx',
  },
  'file-entry:report',
) as ComposerAttachmentReady;

type ProbeHandle = ReturnType<typeof useChatEditDraft> &
  ReturnType<typeof useChatEditing> &
  ReturnType<typeof useComposerActions> & { draft: string; attachmentCount: number };

type EditMessage = (messageId: string, text: string) => Promise<void>;

function Probe({ ref, editMessage }: { ref: Ref<ProbeHandle>; editMessage?: EditMessage }) {
  const { inputRef } = useComposerMeta();
  useImperativeHandle(inputRef, () => ({ focus: mockFocus }) as never, []);
  const editDraft = useChatEditDraft();
  const editing = useChatEditing();
  const composerActions = useComposerActions();
  const { attachments, draft } = useComposerState();
  useImperativeHandle(
    ref,
    () => ({
      ...editDraft,
      ...editing,
      ...composerActions,
      attachmentCount: attachments.length,
      draft,
    }),
    [editDraft, editing, composerActions, attachments.length, draft],
  );
  return editMessage ? (
    <ComposerSurface
      onSend={({ text }) => editDraft.submitEdit(text, false, (id) => editMessage(id, text))}
      onStop={jest.fn()}
      streaming={false}
    />
  ) : null;
}

function render(initialDraft: string, editMessage?: EditMessage) {
  const probeRef = createRef<ProbeHandle>();
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(
      <ComposerTestProvider initialAttachments={[attachment]} initialDraft={initialDraft}>
        <ChatEditingProvider>
          <Probe editMessage={editMessage} ref={probeRef} />
        </ChatEditingProvider>
      </ComposerTestProvider>,
    );
  });
  return { probeRef, renderer };
}

const target: ChatEditingTarget = { messageId: 'user-1', initialText: 'Original question' };
const missingMessage = new AgentProtocolError({
  code: 'MESSAGE_NOT_FOUND',
  message: 'The edited question is unavailable.',
  retryable: false,
});
const acceptEdit = async () => {};

describe('useChatEditDraft', () => {
  beforeEach(() => jest.clearAllMocks());
  test('beginning an edit stashes the draft and attachments and loads the question', () => {
    const { probeRef, renderer } = render('Interrupted draft');
    expect(probeRef.current?.draft).toBe('Interrupted draft');

    act(() => probeRef.current?.beginEdit(target));
    expect(probeRef.current?.draft).toBe('Original question');
    expect(probeRef.current?.attachmentCount).toBe(0);
    expect(mockFocus).toHaveBeenCalledTimes(1);

    act(() => renderer.unmount());
  });

  test('cancelling restores the interrupted draft and attachments exactly once', () => {
    const { probeRef, renderer } = render('Interrupted draft');
    act(() => probeRef.current?.beginEdit(target));

    act(() => probeRef.current?.cancelEdit());
    expect(probeRef.current?.draft).toBe('Interrupted draft');
    expect(probeRef.current?.attachmentCount).toBe(1);
    expect(probeRef.current?.editing).toBeNull();

    // The stash is spent: the next edit starts from the live composer state.
    act(() => probeRef.current?.beginEdit(target));
    expect(probeRef.current?.draft).toBe('Original question');
    expect(probeRef.current?.attachmentCount).toBe(0);

    act(() => renderer.unmount());
  });

  test('keeps the edit through a same-key handoff and restores only the departing buffer', async () => {
    const ref = createRef<ProbeHandle>();
    const first = new ComposerDraft('Draft A', [attachment]);
    const second = new ComposerDraft('Draft B');
    const tree = (sessionKey: number, draftStore: ComposerDraft) => (
      <ComposerSessionProvider sessionKey={sessionKey} draftStore={draftStore}>
        <ChatEditingProvider sessionKey={sessionKey}>
          <Probe ref={ref} />
        </ChatEditingProvider>
      </ComposerSessionProvider>
    );
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(tree(1, first));
    });
    act(() => ref.current?.beginEdit(target));
    act(() => renderer.update(tree(1, first)));
    expect(ref.current?.editing).toEqual(target);
    expect(first.text.get()).toBe(target.initialText);
    expect(first.attachments.get()).toEqual([]);
    const admission = Promise.withResolvers<void>();
    const submitted = ref.current!.submitEdit('Changed question', false, () => admission.promise);
    act(() => renderer.update(tree(2, second)));
    expect(ref.current?.editing).toBeNull();
    expect(ref.current?.draft).toBe('Draft B');
    expect(first.text.get()).toBe('Draft A');
    expect(first.attachments.get()).toEqual([attachment]);
    await act(async () => {
      admission.reject(missingMessage);
      await submitted;
    });
    expect(second.text.get()).toBe('Draft B');
    expect(second.attachments.get()).toEqual([]);
    act(() => renderer.unmount());
  });

  test('successful admission restores the interrupted draft and attachments', async () => {
    const { probeRef, renderer } = render('Interrupted draft');
    act(() => probeRef.current?.beginEdit(target));
    act(() => probeRef.current?.setDraft(''));
    await act(() => probeRef.current!.submitEdit('Revised question', false, acceptEdit));
    expect(probeRef.current?.editing).toBeNull();
    expect(probeRef.current?.draft).toBe('Interrupted draft');
    expect(probeRef.current?.attachmentCount).toBe(1);
    act(() => probeRef.current?.beginEdit(target));
    expect(probeRef.current?.draft).toBe('Original question');
    expect(probeRef.current?.attachmentCount).toBe(0);
    act(() => probeRef.current?.cancelEdit());
    expect(probeRef.current?.draft).toBe('Interrupted draft');
    expect(probeRef.current?.attachmentCount).toBe(1);

    act(() => renderer.unmount());
  });

  test('successful admission preserves text and attachments added while awaiting it', async () => {
    const { probeRef, renderer } = render('Interrupted draft');
    act(() => probeRef.current?.beginEdit(target));
    act(() => {
      probeRef.current?.setDraft('New text typed during admission');
      probeRef.current?.addAttachments([
        {
          ...attachment,
          id: 'new-attachment',
          fileEntryId: '00000000-0000-7000-8000-000000000002',
        },
      ]);
    });
    await act(() => probeRef.current!.submitEdit('Revised question', false, acceptEdit));
    expect(probeRef.current?.draft).toBe('Interrupted draft\nNew text typed during admission');
    expect(probeRef.current?.attachmentCount).toBe(2);
    expect(probeRef.current?.editing).toBeNull();
    act(() => renderer.unmount());
  });

  test.each(['cancel', 'commit'])(
    'switching questions loads the new text and keeps the original stash on %s',
    async (exit) => {
      const { probeRef, renderer } = render('Interrupted draft');
      act(() => probeRef.current?.beginEdit(target));
      act(() => probeRef.current?.setDraft('Revised first question'));
      act(() =>
        probeRef.current?.beginEdit({ messageId: 'user-2', initialText: 'Second question' }),
      );
      expect(probeRef.current?.editing?.messageId).toBe('user-2');
      expect(probeRef.current?.draft).toBe('Second question');
      expect(probeRef.current?.attachmentCount).toBe(0);
      expect(mockFocus).toHaveBeenCalledTimes(2);
      act(() => probeRef.current?.setDraft('Revised second question'));
      // Re-selecting the same target must not overwrite an in-progress revision.
      act(() =>
        probeRef.current?.beginEdit({ messageId: 'user-2', initialText: 'Second question' }),
      );
      expect(probeRef.current?.draft).toBe('Revised second question');
      if (exit === 'commit') {
        act(() => probeRef.current?.setDraft(''));
        await act(() => probeRef.current!.submitEdit('Revised second question', false, acceptEdit));
      } else act(() => probeRef.current?.cancelEdit());
      expect(probeRef.current?.draft).toBe('Interrupted draft');
      expect(probeRef.current?.attachmentCount).toBe(1);
      expect(probeRef.current?.editing).toBeNull();
      // A fresh edit of the same question must load again after the prior session ended.
      act(() =>
        probeRef.current?.beginEdit({ messageId: 'user-2', initialText: 'Second question' }),
      );
      expect(probeRef.current?.draft).toBe('Second question');
      act(() => renderer.unmount());
    },
  );

  test('cancel without an edit session is a no-op', () => {
    const { probeRef, renderer } = render('Interrupted draft');
    act(() => probeRef.current?.cancelEdit());
    expect(probeRef.current?.draft).toBe('Interrupted draft');
    expect(probeRef.current?.attachmentCount).toBe(1);

    act(() => renderer.unmount());
  });
  test.each(['cancel', 'switch'] as const)(
    'a late missing-message rejection leaves the draft alone after %s',
    async (action) => {
      const { probeRef, renderer } = render('Interrupted draft');
      act(() => probeRef.current?.beginEdit(target));
      const { submitEdit } = probeRef.current!;
      let reject!: (error: unknown) => void;
      const submission = new Promise<void>((_, fail) => (reject = fail));
      const result = submitEdit('Revised question', false, () => submission);

      const next = { messageId: 'user-2', initialText: 'Second question' };
      act(() => {
        if (action === 'cancel') probeRef.current?.cancelEdit();
        else probeRef.current?.beginEdit(next);
      });
      await act(async () => {
        reject(missingMessage);
        await result;
      });

      expect(probeRef.current?.editing).toEqual(action === 'cancel' ? null : next);
      expect(probeRef.current?.draft).toBe(
        action === 'cancel' ? 'Interrupted draft' : 'Second question',
      );
      expect(probeRef.current?.attachmentCount).toBe(action === 'cancel' ? 1 : 0);

      const send = jest.fn(acceptEdit);
      await submitEdit('Old request finished preparing', false, send);
      expect(send).not.toHaveBeenCalled();
      act(() => renderer.unmount());
    },
  );

  test.each([
    ['MESSAGE_NOT_FOUND', missingMessage, null, '  Revised question  \nInterrupted draft', 1],
    [
      'SESSION_BUSY',
      new AgentProtocolError({ code: 'SESSION_BUSY', message: 'Busy', retryable: true }),
      target,
      '  Revised question  ',
      0,
    ],
  ] as const)(
    '%s preserves the attempted text and updates edit mode',
    async (code, error, editing, draft, attachmentCount) => {
      const editMessage = jest.fn().mockRejectedValueOnce(error);
      const { probeRef, renderer } = render('Interrupted draft', editMessage);
      act(() => probeRef.current?.beginEdit(target));
      act(() => probeRef.current?.setDraft('  Revised question  '));

      await act(() => renderer.root.findByType('Composer' as never).props.onSend());

      expect(editMessage).toHaveBeenCalledWith(target.messageId, 'Revised question');
      expect(probeRef.current?.editing).toEqual(editing);
      expect(probeRef.current?.draft).toBe(draft);
      expect(probeRef.current?.attachmentCount).toBe(attachmentCount);
      if (code === 'MESSAGE_NOT_FOUND')
        expect(mockToastShow).toHaveBeenCalledWith({
          label: 'chat.history.messageUnavailable',
          variant: 'danger',
        });
      act(() => renderer.unmount());
    },
  );

  test.each([
    ['Original question', false, 'MESSAGE_CONFLICT'],
    ['   ', false, 'MESSAGE_CONFLICT'],
    ['Revised question', true, 'SESSION_BUSY'],
  ] as const)('does not submit %j while busy is %s', async (text, isBusy, code) => {
    const { probeRef, renderer } = render('Interrupted draft');
    act(() => probeRef.current?.beginEdit(target));
    const send = jest.fn(acceptEdit);
    await expect(probeRef.current!.submitEdit(text, isBusy, send)).rejects.toMatchObject({
      view: { code },
    });
    expect(send).not.toHaveBeenCalled();
    expect(probeRef.current?.editing).toEqual(target);
    act(() => renderer.unmount());
  });
});
