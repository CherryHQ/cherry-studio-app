import { BottomSheet, Button, Input } from '@cherrystudio/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ConversationSnapshot, ResourceValue } from '@/frontend/appShell/conversation';
import type { InteractionForm } from '@/shared/contracts/interaction';

import { ConversationApprovals } from '../ConversationApprovals';
import { ConversationQuestionSheet } from '../ConversationQuestionSheet';
import type { ToolApprovalRespondInput } from '../ToolApprovalSheet';
import type {
  QuestionFormAnswer,
  QuestionFormQuestion,
} from '../UserQuestionSheet/useUserQuestionForm';

let questionSheet:
  | {
      open: boolean;
      questions: readonly QuestionFormQuestion[];
      allowSkip: boolean;
      disabled: boolean;
      onRespond(answers: QuestionFormAnswer[]): Promise<'applied' | 'pending'>;
    }
  | undefined;
jest.mock('../UserQuestionSheet', () => ({
  UserQuestionSheet: (props: typeof questionSheet) => {
    questionSheet = props;
    return null;
  },
}));
const mockToast = jest.fn();
const mockRecipientQuery = jest.fn((_path?: unknown, _options?: unknown) => ({
  data: undefined,
  isPending: false,
  refetch: jest.fn(),
}));
jest.mock('@/frontend/data', () => ({
  useQuery: (path: unknown, options: unknown) => mockRecipientQuery(path, options),
}));
let sheet: {
  isOpen: boolean;
  canRespond: boolean;
  onRespond(input: ToolApprovalRespondInput): Promise<void>;
  approvals: { approvalId: string; input: unknown }[];
};
let errorSheetOpen = false;
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const { Pressable, Text, TextInput, View } = jest.requireActual('react-native');
  return {
    BottomSheet: (props: { children: React.ReactNode; open: boolean; testID?: string }) => {
      if (!props.testID && props.open) errorSheetOpen = true;
      return props.open ? createElement(View, { testID: props.testID }, props.children) : null;
    },
    Button: Object.assign((props: object) => createElement(Pressable, props), { Label: Text }),
    ContentState: { Loading: () => null, Error: () => null },
    Input: TextInput,
    SelectionIndicator: () => null,
    useToast: () => ({ toast: { show: mockToast } }),
  };
});
jest.mock('@/frontend/components/Composer', () => ({
  useComposerKeyboardInterruption: () => undefined,
}));
jest.mock('@/frontend/components/MarkdownText', () => ({ MarkdownText: () => null }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../ToolApprovalSheet', () => ({
  ToolApprovalSheet: (props: typeof sheet) => {
    sheet = props;
    return null;
  },
}));

let renderer: ReactTestRenderer;
let queryClient: QueryClient;
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
function fixture() {
  const respond = jest.fn(async () => ({
    state: 'pending' as const,
    operationId: 'command' as never,
  }));
  const cancel = jest.fn(async () => ({ state: 'applied' as const, value: undefined }));
  const read = jest.fn(
    async (_signal: AbortSignal): Promise<ResourceValue> => ({
      kind: 'json' as const,
      complete: true as const,
      value: { path: '/approved' },
    }),
  );
  let snapshot: ConversationSnapshot = {
    title: '',
    freshness: { state: 'current' },
    liveMessages: [],
    interactions: [
      {
        id: 'decision',
        kind: 'decision',
        title: 'Write file',
        state: 'pending',
        input: { kind: 'deferred', key: 'input', read },
        respond: { availability: { state: 'enabled' }, execute: respond },
      },
    ],
    executions: [
      {
        id: 'execution',
        state: 'awaiting-approval',
        cancel: { availability: { state: 'enabled' }, execute: cancel },
      },
    ],
  };
  return {
    respond,
    read,
    get snapshot() {
      return snapshot;
    },
    update(next: ConversationSnapshot) {
      snapshot = next;
    },
  };
}
async function render(test: ReturnType<typeof fixture>) {
  sheet = undefined!;
  questionSheet = undefined;
  await act(async () => {
    const tree = (
      <QueryClientProvider client={queryClient}>
        <ConversationApprovals snapshot={test.snapshot} />
        <ConversationQuestionSheet snapshot={test.snapshot} />
      </QueryClientProvider>
    );
    if (renderer) renderer.update(tree);
    else renderer = create(tree);
    await settle();
  });
  await act(settle);
}
beforeEach(() => {
  jest.clearAllMocks();
  questionSheet = undefined;
  errorSheetOpen = false;
  sheet = undefined!;
  queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } });
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined!;
  queryClient.clear();
});

it('responds only to the bound loaded decision and treats an accepted pending receipt as pending', async () => {
  const test = fixture();
  await render(test);
  expect(sheet.canRespond).toBe(true);
  expect(sheet.approvals[0].input).toEqual({ path: '/approved' });
  await act(async () => sheet.onRespond({ approvalId: 'stale-decision', approved: true }));
  expect(test.respond).not.toHaveBeenCalled();
  await act(async () => sheet.onRespond({ approvalId: 'decision', approved: true }));
  expect(test.respond).toHaveBeenCalledWith({ kind: 'approve' });
  expect(mockToast).not.toHaveBeenCalled();
});

it('releases the approval overlay while offline and restores the same decision after recovery', async () => {
  const test = fixture();
  const connected = test.snapshot;
  await render(test);
  expect(sheet.isOpen).toBe(true);
  test.update({
    ...connected,
    freshness: { state: 'cached', reason: 'offline' },
    interactions: connected.interactions.map((item) => ({
      ...item,
      respond: { availability: { state: 'disabled', reason: 'offline' }, execute: test.respond },
    })),
  });
  await render(test);
  expect(sheet.isOpen).toBe(false);
  expect(sheet.canRespond).toBe(false);
  await act(async () => sheet.onRespond({ approvalId: 'decision', approved: true }));
  expect(test.respond).not.toHaveBeenCalled();
  test.update(connected);
  await render(test);
  expect(sheet.isOpen).toBe(true);
  expect(sheet.canRespond).toBe(true);
  expect(sheet.approvals[0]).toMatchObject({
    approvalId: 'decision',
    input: { path: '/approved' },
  });
});

it('retirement removes sensitive resource values and cancels outstanding reads', async () => {
  const test = fixture();
  await render(test);
  expect(
    queryClient
      .getQueryCache()
      .findAll()
      .some((query) => query.state.data),
  ).toBe(true);
  await act(async () =>
    test.update({
      ...test.snapshot,
      freshness: { state: 'retired' },
      interactions: [],
      executions: [],
    }),
  );
  await render(test);
  expect(sheet.approvals).toEqual([]);
  expect(
    queryClient
      .getQueryCache()
      .findAll()
      .every((query) => !query.state.data),
  ).toBe(true);
});

it('cannot approve before the full input is read and aborts that read on release', async () => {
  const test = fixture();
  test.read.mockImplementation(() => new Promise(() => {}));
  await render(test);
  expect(sheet.canRespond).toBe(false);
  await act(async () => sheet.onRespond({ approvalId: 'decision', approved: false }));
  expect(test.respond).not.toHaveBeenCalled();
  const signal = test.read.mock.calls[0][0];
  await act(async () => renderer.unmount());
  renderer = undefined!;
  expect(signal.aborted).toBe(true);
});

it('presents a desktop question form in the sheet and returns text-keyed answers', async () => {
  const test = fixture();
  const questions = [
    {
      question: '目录？',
      header: 'Workspace',
      multiple: true,
      options: [{ label: 'src', description: 'Sources' }, { label: 'docs' }],
    },
  ];
  test.read.mockResolvedValue({ kind: 'question', questions });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, kind: 'question' })),
  });
  await render(test);
  expect(sheet.approvals).toEqual([]);
  expect(questionSheet?.allowSkip).toBe(false);
  expect(questionSheet?.disabled).toBe(false);
  expect(questionSheet?.questions).toEqual([
    {
      id: '目录？',
      header: 'Workspace',
      question: '目录？',
      selection: 'multiple',
      options: [
        { id: 'src', label: 'src', description: 'Sources' },
        { id: 'docs', label: 'docs', description: undefined },
      ],
    },
  ]);
  await act(async () =>
    questionSheet!.onRespond([
      {
        questionId: '目录？',
        selectedOptionIds: ['src', 'docs'],
        text: 'and tests',
        skipped: false,
      },
    ]),
  );
  expect(test.respond).toHaveBeenCalledWith({
    kind: 'answer',
    answers: { '目录？': 'src, docs, and tests' },
  });
});

it('shows a retryable state while a deferred question form cannot be read', async () => {
  const test = fixture();
  test.read.mockRejectedValueOnce(new Error('offline'));
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, kind: 'question' })),
  });
  await render(test);
  expect(questionSheet).toBeUndefined();
  expect(errorSheetOpen).toBe(true);
  expect(sheet.approvals).toEqual([]);
  expect(test.read).toHaveBeenCalledTimes(1);
});

it('hides a disconnected question and reopens the retained form when the source recovers', async () => {
  const test = fixture();
  test.read.mockResolvedValue({
    kind: 'question',
    questions: [{ question: 'Where?', multiple: false, options: [] }],
  });
  const connected: ConversationSnapshot = {
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, kind: 'question' })),
  };
  test.update(connected);
  await render(test);
  expect(questionSheet?.open).toBe(true);
  const questions = questionSheet!.questions;

  test.update({
    ...connected,
    freshness: { state: 'cached', reason: 'offline' },
    interactions: connected.interactions.map((item) => ({
      ...item,
      respond: { availability: { state: 'disabled', reason: 'offline' }, execute: test.respond },
    })),
  });
  await render(test);
  expect(questionSheet?.open).toBe(false);
  expect(questionSheet?.disabled).toBe(true);
  expect(questionSheet?.questions).toEqual(questions);
  await expect(
    questionSheet!.onRespond([
      { questionId: 'Where?', selectedOptionIds: [], text: 'Hangzhou', skipped: false },
    ]),
  ).rejects.toThrow();
  expect(test.respond).not.toHaveBeenCalled();

  test.update(connected);
  await render(test);
  expect(questionSheet?.open).toBe(true);
  expect(questionSheet?.disabled).toBe(false);
  expect(questionSheet?.questions).toEqual(questions);

  // A response being sent keeps its sheet visible; it does not mean the source is disconnected.
  test.update({
    ...connected,
    interactions: connected.interactions.map((item) => ({
      ...item,
      respond: { availability: { state: 'disabled', reason: 'busy' }, execute: test.respond },
    })),
  });
  await render(test);
  expect(questionSheet?.open).toBe(true);
  expect(questionSheet?.disabled).toBe(true);
});

it('does not block connection recovery with an unreadable question error sheet while offline', async () => {
  const test = fixture();
  test.read.mockRejectedValue(new Error('offline'));
  test.update({
    ...test.snapshot,
    freshness: { state: 'cached', reason: 'offline' },
    interactions: test.snapshot.interactions.map((item) => ({
      ...item,
      kind: 'question',
      respond: { availability: { state: 'disabled', reason: 'offline' }, execute: test.respond },
    })),
  });
  await render(test);
  expect(questionSheet).toBeUndefined();
  expect(errorSheetOpen).toBe(false);
});

it('preserves option IDs and skipping, and allows retry when a user answer is rejected', async () => {
  const test = fixture();
  const input: ResourceValue = {
    kind: 'user-question',
    question: {
      questions: [
        {
          id: 'choice',
          question: 'Choose',
          selection: 'single',
          options: [
            { id: 'a', label: 'Same label' },
            { id: 'b', label: 'Same label' },
          ],
        },
      ],
    },
  };
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({
      ...item,
      kind: 'question',
      input: { kind: 'inline', value: input },
    })),
  });
  await render(test);
  expect(test.read).not.toHaveBeenCalled();
  expect(questionSheet?.allowSkip).toBe(true);
  expect(questionSheet?.questions).toBe(input.question.questions);
  const answer = [{ questionId: 'choice', selectedOptionIds: [], text: '', skipped: true }];
  const edited = [
    { questionId: 'choice', selectedOptionIds: ['b'], text: 'extra', skipped: false },
  ];
  // The fixture's response has no receipt yet, so the form must stay editable for a resubmission.
  await expect(questionSheet!.onRespond(answer)).resolves.toBe('pending');
  expect(test.respond).toHaveBeenCalledWith({ kind: 'user-answer', answer: { answers: answer } });
  test.respond.mockResolvedValueOnce({ state: 'applied', value: undefined } as never);
  await expect(questionSheet!.onRespond(answer)).resolves.toBe('applied');
  test.respond.mockResolvedValueOnce({ state: 'rejected', failure: { code: 'conflict' } } as never);
  await expect(questionSheet!.onRespond(edited)).rejects.toThrow();
  expect(test.respond).toHaveBeenLastCalledWith({
    kind: 'user-answer',
    answer: { answers: edited },
  });
  expect(test.respond).toHaveBeenCalledTimes(3);
});

it('keeps the question visible but blocks responses while an approval takes priority', async () => {
  const test = fixture();
  const question = {
    ...test.snapshot.interactions[0],
    id: 'question',
    kind: 'question' as const,
    input: {
      kind: 'inline' as const,
      value: {
        kind: 'user-question' as const,
        question: {
          questions: [
            { id: 'notes', question: 'Notes?', selection: 'single' as const, options: [] },
          ],
        },
      },
    },
  };
  test.update({ ...test.snapshot, interactions: [question] });
  await render(test);
  const questions = questionSheet!.questions;
  expect(questionSheet?.open).toBe(true);
  expect(questionSheet?.disabled).toBe(false);
  expect(sheet.approvals).toEqual([]);
  const approval = {
    ...question,
    id: 'approval',
    kind: 'decision' as const,
    input: { kind: 'deferred' as const, key: 'approval', read: test.read },
  };
  test.update({ ...test.snapshot, interactions: [approval, question] });
  await render(test);
  expect(sheet.approvals.map((item) => item.approvalId)).toEqual(['approval']);
  expect(questionSheet?.questions).toBe(questions);
  expect(questionSheet?.open).toBe(false);
  expect(questionSheet?.disabled).toBe(true);
  await expect(
    questionSheet!.onRespond([
      { questionId: 'notes', selectedOptionIds: [], text: 'Answer', skipped: false },
    ]),
  ).rejects.toThrow();
  expect(test.respond).not.toHaveBeenCalled();
  test.update({ ...test.snapshot, interactions: [question] });
  await render(test);
  expect(questionSheet?.open).toBe(true);
  expect(questionSheet?.disabled).toBe(false);
  test.update({ ...test.snapshot, interactions: [] });
  await render(test);
  // The answered request stays mounted, closed and inert, for the sheet's close animation.
  expect(questionSheet?.questions).toBe(questions);
  expect(questionSheet?.open).toBe(false);
  expect(questionSheet?.disabled).toBe(true);
});

const declarativeForm: InteractionForm = {
  version: 1,
  formType: 'approval',
  title: 'Allow configuration?',
  subtitle: 'Access requested by Desktop',
  actions: [
    { id: 'allow-once', label: 'Allow once', tone: 'primary', submitMode: 'validate-required' },
    {
      id: 'allow-always',
      label: 'Always allow',
      tone: 'secondary',
      submitMode: 'validate-required',
      description: 'Remember this decision',
    },
    { id: 'cancel', label: 'Cancel', tone: 'destructive', submitMode: 'always', isDismiss: true },
  ],
  notices: [
    { tone: 'info', text: 'Review this request' },
    { tone: 'warning', text: 'This applies to future sessions', actionId: 'allow-always' },
  ],
  fields: [{ kind: 'text', id: 'scope', label: 'Scope', defaultValue: 'workspace' }],
  dismissActionId: 'cancel',
};

function dynamicSheet() {
  return renderer.root
    .findAllByType(BottomSheet)
    .find(({ props }) => props.testID === 'remote-interaction-sheet');
}
function formAction(id: string) {
  return renderer.root
    .findAllByType(Button)
    .find(({ props }) => props.testID === `remote-interaction-action-${id}`)!;
}

it.each([
  ['decision', true],
  ['question', false],
] as const)(
  'routes a Desktop %s form to its dynamic actions only (hasForm: %s)',
  async (kind, hasForm) => {
    const test = fixture();
    test.read.mockResolvedValue({ kind: 'interaction-form', form: declarativeForm });
    test.update({
      ...test.snapshot,
      interactions: test.snapshot.interactions.map((item) => ({ ...item, kind, hasForm })),
    });
    await render(test);

    expect(dynamicSheet()?.props).toMatchObject({ open: true, title: declarativeForm.title });
    expect(sheet?.isOpen).not.toBe(true);
    expect(questionSheet).toBeUndefined();
    expect(test.read).toHaveBeenCalledTimes(1);
    const global = dynamicSheet()!.findAllByProps({ testID: 'remote-interaction-notice' })[0];
    expect(global.findAllByProps({ children: 'Review this request' }).length).toBeGreaterThan(0);
    const always = formAction('allow-always');
    expect(
      always.parent?.findAllByProps({ children: 'This applies to future sessions' }).length,
    ).toBeGreaterThan(0);
    expect(
      formAction('allow-once').parent?.findAllByProps({
        children: 'This applies to future sessions',
      }),
    ).toHaveLength(0);
    await act(async () => formAction('allow-once').props.onPress());
    expect(test.respond).toHaveBeenCalledWith({
      kind: 'submit',
      actionId: 'allow-once',
      values: { scope: 'workspace' },
    });
    await act(async () => dynamicSheet()!.props.onClose());
    expect(test.respond).toHaveBeenLastCalledWith({ kind: 'submit', actionId: 'cancel' });
  },
);

it('keeps a flagged Desktop question behind a local approval and opens it when the head clears', async () => {
  const test = fixture();
  test.read.mockResolvedValue({ kind: 'interaction-form', form: declarativeForm });
  const desktop = {
    ...test.snapshot.interactions[0],
    kind: 'question' as const,
    hasForm: true,
  };
  const localRespond = jest.fn(async () => ({ state: 'applied' as const, value: undefined }));
  const local = {
    ...desktop,
    id: 'local',
    kind: 'decision' as const,
    toolName: 'health_data',
    hasForm: undefined,
    healthDataSharing: { providerId: 'model-provider' },
    input: {
      kind: 'inline' as const,
      value: { kind: 'json' as const, complete: true as const, value: { range: 'today' } },
    },
    respond: { availability: { state: 'enabled' as const }, execute: localRespond },
  };
  test.update({ ...test.snapshot, interactions: [local, desktop] });
  await render(test);
  expect(sheet.isOpen).toBe(true);
  expect(sheet.approvals).toMatchObject([
    { approvalId: 'local', toolName: 'health_data', input: { range: 'today' } },
  ]);
  expect(dynamicSheet()).toBeUndefined();
  expect(test.read).not.toHaveBeenCalled();
  expect(mockRecipientQuery).toHaveBeenCalledWith('/providers/:id', {
    enabled: true,
    params: { id: 'model-provider' },
  });
  await act(async () => sheet.onRespond({ approvalId: 'local', approved: false }));
  expect(localRespond).toHaveBeenCalledWith({ kind: 'deny' });
  expect(test.respond).not.toHaveBeenCalled();
  test.update({ ...test.snapshot, interactions: [{ ...local, state: 'denied' }, desktop] });
  await render(test);
  expect(sheet.isOpen).toBe(false);
  expect(dynamicSheet()?.props.open).toBe(true);
  expect(test.read).toHaveBeenCalledTimes(1);
});

it('keeps a known form with an unreadable resource out of both legacy sheets', async () => {
  const test = fixture();
  test.read.mockRejectedValue(new Error('invalid form'));
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, hasForm: true })),
  });
  await render(test);
  expect(errorSheetOpen).toBe(true);
  expect(sheet?.isOpen).toBe(false);
  expect(sheet?.approvals).toEqual([]);
  expect(questionSheet).toBeUndefined();
  expect(dynamicSheet()).toBeUndefined();
  expect(test.respond).not.toHaveBeenCalled();
});

it('retains the form draft across descriptor updates and resets it on a new input revision', async () => {
  const test = fixture();
  test.read.mockResolvedValue({ kind: 'interaction-form', form: declarativeForm });
  const interaction = { ...test.snapshot.interactions[0], hasForm: true };
  test.update({ ...test.snapshot, interactions: [interaction] });
  await render(test);
  const input = () => dynamicSheet()!.findByType(Input);
  act(() => input().props.onChangeText('Edited scope'));

  test.update({
    ...test.snapshot,
    interactions: [{ ...interaction, input: { ...interaction.input } }],
  });
  await render(test);
  expect(input().props.value).toBe('Edited scope');
  expect(test.read).toHaveBeenCalledTimes(1);
  expect(test.read.mock.calls[0][0].aborted).toBe(false);

  test.update({
    ...test.snapshot,
    interactions: [
      { ...interaction, input: { kind: 'deferred', key: 'new-revision', read: test.read } },
    ],
  });
  await render(test);
  expect(input().props.value).toBe('workspace');
  expect(test.read).toHaveBeenCalledTimes(2);
});

it('keeps a dismissed form closed while pending and mounted until onClosed fires after settlement', async () => {
  const test = fixture();
  test.read.mockResolvedValue({ kind: 'interaction-form', form: declarativeForm });
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, hasForm: true })),
  });
  await render(test);
  expect(dynamicSheet()?.props.open).toBe(true);

  await act(async () => dynamicSheet()!.props.onClose());
  expect(test.respond).toHaveBeenCalledWith({ kind: 'submit', actionId: 'cancel' });
  expect(dynamicSheet()?.props.open).toBe(false);

  test.update({ ...test.snapshot, interactions: [] });
  await render(test);
  expect(dynamicSheet()?.props.open).toBe(false);
  expect(renderer.root.findByProps({ form: declarativeForm }).props.disabled).toBe(true);

  await act(async () => dynamicSheet()!.props.onClosed());
  expect(dynamicSheet()).toBeUndefined();
});

it('re-opens a dismissed form when its submission is rejected', async () => {
  const test = fixture();
  test.read.mockResolvedValue({ kind: 'interaction-form', form: declarativeForm });
  test.respond.mockResolvedValueOnce({ state: 'rejected', failure: { code: 'conflict' } } as never);
  test.update({
    ...test.snapshot,
    interactions: test.snapshot.interactions.map((item) => ({ ...item, hasForm: true })),
  });
  await render(test);
  await act(async () => dynamicSheet()!.props.onClose());
  expect(dynamicSheet()?.props.open).toBe(true);
});
