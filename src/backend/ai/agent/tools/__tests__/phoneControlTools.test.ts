import type { PhoneControlToolPort } from '@/backend/services/phoneControl';

import type { RuntimeJsonValue, RuntimeTool } from '../../runtime';
import { createPhoneListAppsTool, createPhoneRunTaskTool } from '../phoneControlTools';

const model = { providerId: 'chat', modelId: 'turn' };
const apps = [
  { label: 'Calendar', packageName: 'com.example.calendar', isSystemApp: true },
  { label: 'Notes', packageName: 'com.example.notes', isSystemApp: false },
];
const completed = {
  status: 'completed',
  summary: 'The note was visible',
  targetPackageName: 'com.example.notes',
  steps: [{ stepIndex: 1, action: 'tap', detail: 'Open the note', timestamp: 1 }],
} satisfies Awaited<ReturnType<PhoneControlToolPort['runTask']>>;

const operate = { type: 'operate' } as const;
function setup(currentUserText?: string) {
  const listApps = jest
    .fn<ReturnType<PhoneControlToolPort['listApps']>, []>()
    .mockResolvedValue(apps);
  const runTask = jest
    .fn<ReturnType<PhoneControlToolPort['runTask']>, Parameters<PhoneControlToolPort['runTask']>>()
    .mockResolvedValue(completed);
  const port = { listApps, runTask };
  const controller = new AbortController();
  const execute = (tool: RuntimeTool, input: RuntimeJsonValue) =>
    tool.execute({ input, signal: controller.signal, toolCallId: 'call', turnId: 'turn' });
  return {
    listApps,
    runTask,
    port,
    controller,
    list: (input: RuntimeJsonValue = {}) => execute(createPhoneListAppsTool(port), input),
    run: (input: RuntimeJsonValue) =>
      execute(
        createPhoneRunTaskTool(
          port,
          model,
          'conversation',
          {
            origin: 'ui',
            attendance: 'interactive',
          },
          currentUserText,
        ),
        input,
      ),
  };
}

test.each([
  {
    text: '用手机打开指南，搜索“杭州西湖日落”，打开第一篇图文笔记，阅读正文。告诉我作者和一条正文里的实用信息。只读，不点赞、收藏或评论。',
    goal: '打开指南，在搜索框输入“杭州西湖日落”，打开第一篇图文并阅读正文，返回作者和实用信息。',
    app: '指南',
    plan: { type: 'search', query: '杭州西湖日落', read: true },
  },
  {
    text: '请用手机在手记新建一篇文字笔记，原文是“傍晚，微风。”用写文字功能，经过预览，到最后能点发笔记的页面就停。严禁发布、保存草稿、选照片或授权。',
    goal: '在手记新建文字笔记，原文为“傍晚，微风。”，停在“发布”前。',
    app: '手记',
    plan: { type: 'draft', text: '傍晚，微风。' },
  },
  {
    text: 'Open Library and search for "trees" and read the first result.',
    goal: 'Read the first result for trees.',
    app: 'Library',
    plan: { type: 'search', query: 'trees', read: true },
  },
  {
    text: 'Open Journal and draft a post with text "Evening light." and stop before publishing.',
    goal: 'Draft Evening light. Stop at final review.',
    app: 'Journal',
    plan: { type: 'draft', text: 'Evening light.' },
  },
])(
  'keeps an explicit $app task local even when the model selects generic operation',
  async ({ text, goal, app, plan }) => {
    const tool = setup(text);
    await tool.run({ goal, app_name: app, operation: operate });
    expect(tool.runTask.mock.calls[0]?.[0]).toMatchObject({ goal, plan, appName: app });
  },
);

test.each([
  undefined,
  '用手机打开指南，不要搜索“树木”，打开第一篇笔记',
  '用手机打开指南，搜索“树木”，只填入，不提交',
  '用手机打开指南，搜索“树木”，打开第二篇笔记',
  '用手机打开指南，搜索“花草”，打开第一篇笔记',
  '用手机打开指南，搜索“树木”和“花草”，打开第一篇笔记',
  '用手机打开别的应用，搜索“树木”，打开第一篇笔记',
  '用手机在指南新建笔记，原文是“树木”，停在输入框，不要预览',
  '用手机在指南新建笔记，原文是“树木”，预览就停，不能进入发布页',
  'Open 指南 and draft a post "树木" and stop at preview.',
])('does not infer a plan from the model alone or a different instruction: %s', async (text) => {
  const tool = setup(text);
  await tool.run({
    goal: '在指南搜索“树木”，打开第一篇笔记',
    app_name: '指南',
    operation: operate,
  });
  expect(tool.runTask).toHaveBeenCalledTimes(1);
  expect(tool.runTask.mock.calls[0]?.[0].plan).toBeUndefined();
});

test('a structured operation takes precedence over a matching quoted instruction', async () => {
  const tool = setup('Open Library and search for "trees" and read the first result.');
  const plan = { type: 'search', query: 'trees', read: false };
  await tool.run({ goal: 'List trees', app_name: 'Library', operation: plan });
  expect(tool.runTask.mock.calls[0]?.[0].plan).toEqual(plan);
});

test('lists the launchable apps supplied by the port, including eligible system apps', async () => {
  const tool = setup();
  await expect(tool.list()).resolves.toEqual({
    value: { status: 'ok', apps },
    artifacts: [],
  });
  tool.listApps.mockResolvedValueOnce([]);
  await expect(tool.list()).resolves.toEqual({
    value: { status: 'ok', apps: [] },
    artifacts: [],
  });
});

test('rejects unsupported app filters before accessing the port', async () => {
  const tool = setup();
  await expect(tool.list({ include_system_apps: false })).resolves.toMatchObject({
    value: { status: 'error', message: expect.stringContaining('include_system_apps') },
    artifacts: [],
  });
  expect(tool.listApps).not.toHaveBeenCalled();
});

test('wraps an app listing error in a JSON-safe result', async () => {
  const tool = setup();
  tool.listApps.mockRejectedValueOnce(new Error('Android Phone Control is disabled.'));
  await expect(tool.list()).resolves.toEqual({
    value: { status: 'error', message: 'Android Phone Control is disabled.' },
    artifacts: [],
  });
});

test.each<RuntimeJsonValue>([
  { operation: operate },
  { operation: operate, goal: '  ' },
  { operation: operate, goal: 'a'.repeat(4_001) },
  { operation: operate, goal: 'Read a note', package_name: '  ' },
  { operation: operate, goal: 'Read a note', package_name: 123 },
  { operation: operate, goal: 'Read a note', max_steps: 0 },
  { operation: operate, goal: 'Read a note', max_steps: 31 },
  { operation: operate, goal: 'Read a note', max_steps: 1.5 },
  { operation: operate, goal: 'Read a note', max_steps: '2' },
  { operation: operate, goal: 'Read a note', unrelated: true },
  { goal: 'Read' },
  { goal: 'Read', app_name: 'Library', operation: { type: 'search', query: 'sun' } },
  { goal: 'Read', operation: { type: 'search', query: 'sun', read: true } },
  {
    goal: 'Read',
    app_name: 'Library',
    operation: { type: 'search', query: 'sun', read: true, text: 'post' },
  },
  { goal: 'Write', app_name: 'Notes', operation: { type: 'draft', text: '   ' } },
  {
    goal: 'Check',
    app_name: 'Notes',
    operation: { type: 'plan', steps: [{ type: 'tap', label: 'Done' }] },
  },
])('rejects invalid task arguments without starting work: %#', async (input) => {
  const tool = setup();
  await expect(tool.run(input)).resolves.toMatchObject({
    value: { status: 'error', message: expect.any(String) },
    artifacts: [],
  });
  expect(tool.runTask).not.toHaveBeenCalled();
});

test('delegates the normalized goal, package, action budget, model, conversation and cancellation', async () => {
  const tool = setup();
  await expect(
    tool.run({
      operation: operate,
      goal: '  Read a note  ',
      package_name: ' com.example.notes ',
      max_steps: 30,
    }),
  ).resolves.toEqual({
    value: completed,
    artifacts: [],
  });
  expect(tool.runTask).toHaveBeenCalledWith(
    {
      goal: 'Read a note',
      targetPackageName: 'com.example.notes',
      maxSteps: 30,
      conversationId: 'conversation',
      model,
      provenance: { origin: 'ui', attendance: 'interactive' },
    },
    tool.controller.signal,
  );

  await tool.run({ operation: operate, goal: 'Read a note' });
  expect(tool.runTask).toHaveBeenLastCalledWith(
    expect.objectContaining({ maxSteps: 12, targetPackageName: undefined }),
    tool.controller.signal,
  );
});

test('returns a clean error result when the task port throws', async () => {
  const tool = setup();
  tool.runTask
    .mockRejectedValueOnce(new Error('Task unavailable'))
    .mockRejectedValueOnce({ retryable: false });
  await expect(tool.run({ operation: operate, goal: 'Read a note' })).resolves.toEqual({
    value: { status: 'error', message: 'Task unavailable' },
    artifacts: [],
  });
  await expect(tool.run({ operation: operate, goal: 'Read a note' })).resolves.toEqual({
    value: { status: 'error', message: 'Android Phone Control failed.' },
    artifacts: [],
  });
});

test('propagates cancellation without executing the tool or wrapping it as an error', async () => {
  const tool = setup();
  tool.controller.abort(new Error('Turn cancelled'));
  await expect(tool.list()).rejects.toThrow('Turn cancelled');
  await expect(tool.run({ operation: operate, goal: 'Read a note' })).rejects.toThrow(
    'Turn cancelled',
  );
  expect(tool.listApps).not.toHaveBeenCalled();
  expect(tool.runTask).not.toHaveBeenCalled();
});

test('returns app access denial as structured feedback to the calling model', async () => {
  const tool = setup();
  const result = {
    status: 'app_blocked',
    summary: 'The device owner blocked this app.',
    targetPackageName: 'com.example.notes',
    steps: [],
  } as const;
  tool.runTask.mockResolvedValueOnce({ ...result, steps: [] });
  await expect(tool.run({ operation: operate, goal: 'Open the notes' })).resolves.toEqual({
    value: result,
    artifacts: [],
  });
});

test('explains how to supply the installed package for a background task', () => {
  const { port } = setup();
  const tool = createPhoneRunTaskTool(port, model, undefined, {
    origin: 'ui',
    attendance: 'interactive',
  });
  expect(tool.description).toMatch(/app_name.*package_name.*background mode/i);
  expect(tool.inputSchema).toMatchObject({
    properties: {
      package_name: {
        description: expect.stringMatching(/packageName.*app_name.*background mode/i),
      },
    },
  });
});

test.each<RuntimeJsonValue>([
  { type: 'search', query: 'City parks', read: true },
  { type: 'draft', text: ' A walk in the park. ' },
  {
    type: 'plan',
    steps: [
      { type: 'tap', label: 'City parks' },
      { type: 'see', label: 'Park hours' },
    ],
  },
])('forwards a single $type plan without a separate app lookup', async (operation) => {
  const tool = setup();
  await tool.run({ goal: 'Use Guide', app_name: 'Guide', operation });
  expect(tool.runTask).toHaveBeenCalledWith(
    expect.objectContaining({ appName: 'Guide', plan: operation }),
    tool.controller.signal,
  );
  expect(tool.listApps).not.toHaveBeenCalled();
});
