import { createRef, type Ref, useImperativeHandle } from 'react';
import { act, create } from 'react-test-renderer';

import { ComposerTestProvider } from '@/frontend/components/Composer/components/__tests__/_composerTestProvider';
import { ComposerSurface } from '@/frontend/components/Composer/components/ComposerSurface';
import {
  useComposerActions,
  useComposerMeta,
  useComposerState,
} from '@/frontend/components/Composer/context/ComposerProvider';
import {
  createReadyAttachmentDraft,
  type ComposerAttachmentReady,
} from '@/frontend/components/Composer/utils/composerAttachments';
import { AgentProtocolError, type QuoteFields } from '@/shared/contracts/agent';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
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

const mockApi = { get: jest.fn() };
let mockLeaf: string | undefined;
let mockFields: QuoteFields = {};
const mockQuotes = {
  getFields: () => mockFields,
  restoreQuote: (fields: QuoteFields) => {
    mockFields = fields;
  },
};
jest.mock('@/frontend/data', () => ({ useApiClient: () => mockApi }));
jest.mock('../../../../quotes/ChatQuoteContext', () => ({ useChatQuoteActions: () => mockQuotes }));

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
  const editDraft = useChatEditDraft('session', mockLeaf);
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
  beforeEach(() => {
    jest.clearAllMocks();
    mockFields = {};
    mockLeaf = undefined;
    mockApi.get.mockResolvedValue({ items: [{ id: target.messageId }] });
  });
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
      // A refresh before reselecting must not silently replace the conflict baseline.
      act(() =>
        probeRef.current?.beginEdit({ messageId: 'user-2', initialText: 'Concurrent change' }),
      );
      expect(probeRef.current?.editing?.initialText).toBe('Second question');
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

  test('loads an earlier quote on the same question, then restores the interrupted quote and files only when the question leaves the path', async () => {
    mockLeaf = 'leaf-a';
    const quote = {
      id: 'past',
      sourceMessageId: '00000000-0000-7000-8000-000000000001',
      text: 'Past',
      reference: { label: '“Past”', offset: 0 },
    };
    const quoteFields: QuoteFields = { quotes: [quote], quoteAuthor: { role: 'assistant' } };
    const originalFields = { ...quoteFields, quotes: [{ ...quote, id: 'draft' }] };
    mockFields = originalFields;
    const interrupted = '[“Past”](quote://draft)';
    const { probeRef, renderer } = render(interrupted);
    await act(async () => probeRef.current?.beginEdit(target));
    expect(mockFields).toEqual({});
    await act(async () =>
      probeRef.current?.beginEdit({
        ...target,
        quoteFields,
        restoredText: '[“Past”](quote://past)',
      }),
    );
    expect(probeRef.current?.draft).toBe('[“Past”](quote://past)');
    expect(mockFields).toEqual(quoteFields);
    mockLeaf = 'another-answer';
    await act(async () => probeRef.current?.setDraft('Still editing'));
    expect(probeRef.current?.draft).toBe('Still editing');
    expect(mockApi.get).toHaveBeenLastCalledWith(
      '/agent-sessions/session/messages',
      expect.objectContaining({
        query: { aroundMessageId: target.messageId, aroundMode: 'exact', limit: 1 },
      }),
    );
    mockApi.get.mockRejectedValueOnce(
      DataApiErrorFactory.notFound('AgentSessionMessage', target.messageId),
    );
    mockLeaf = 'another-question';
    await act(async () => probeRef.current?.setDraft('Newer edit'));
    expect(probeRef.current?.editing).toBeNull();
    expect(probeRef.current?.draft).toBe(interrupted);
    expect(probeRef.current?.attachmentCount).toBe(1);
    expect(mockFields).toEqual(originalFields);
    act(() => renderer.unmount());
  });

  test('save-only keeps the submitted buffer and further typing on rejection', async () => {
    const { probeRef, renderer } = render('Interrupted draft');
    act(() => probeRef.current?.beginEdit(target));
    act(() => probeRef.current?.setDraft('Attempted save'));
    let reject!: (error: Error) => void;
    const pending = new Promise<void>((_, fail) => {
      reject = fail;
    });
    const result = probeRef.current!.submitEdit('Attempted save', false, () => pending, {
      saveOnly: true,
    });
    expect(probeRef.current?.draft).toBe('Attempted save');
    act(() => probeRef.current?.setDraft((text) => text + ' with more input'));
    await act(async () => {
      reject(new Error('Conflict'));
      await expect(result).rejects.toThrow('Conflict');
    });
    expect(probeRef.current?.draft).toBe('Attempted save with more input');
    expect(probeRef.current?.editing).toEqual(target);
    act(() => renderer.unmount());
  });

  test('save-only restores the interrupted draft on success and keeps the edit on error', async () => {
    const { probeRef, renderer } = render('Interrupted draft');
    act(() => probeRef.current?.beginEdit(target));
    act(() => probeRef.current?.setDraft('Revised in place'));

    await act(() =>
      probeRef.current!.submitEdit('Revised in place', false, acceptEdit, { saveOnly: true }),
    );
    expect(probeRef.current?.editing).toBeNull();
    expect(probeRef.current?.draft).toBe('Interrupted draft');
    expect(probeRef.current?.attachmentCount).toBe(1);

    act(() => probeRef.current?.beginEdit(target));
    act(() => probeRef.current?.setDraft('Attempted save'));
    const busyError = new AgentProtocolError({
      code: 'SESSION_BUSY',
      message: 'Busy',
      retryable: true,
    });
    await act(async () => {
      await expect(
        probeRef.current!.submitEdit(
          'Attempted save',
          false,
          async () => {
            throw busyError;
          },
          { saveOnly: true },
        ),
      ).rejects.toBe(busyError);
    });
    expect(probeRef.current?.editing).toEqual(target);
    expect(probeRef.current?.draft).toBe('Attempted save');
    expect(probeRef.current?.attachmentCount).toBe(0);
    act(() => renderer.unmount());
  });
});
