import type { NshPartBinding, NshTranscriptPart } from '@cherrystudio/ui/components';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { MessageListItem } from '@/frontend/components/Message';
import type { Translate } from '@/frontend/i18n';
import { formatForLocale } from '@/frontend/i18n/format';

import { nshMessageContent } from '../../utils/nshRows';
import { NshMessageParts } from '../NshMessageParts';

let mockCollapse = true;
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [mockCollapse] }));
jest.mock('@/frontend/hooks/file', () => ({
  useFileOcrState: () => undefined,
  useAudioTranscriptionActivity: () => undefined,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values: { count?: number; seconds?: number } = {}) => {
      const labels = jest.requireActual('@/frontend/i18n/locales/zh-cn.json');
      return (labels[key] ?? labels[key + '_other'] ?? key)
        .replace('{{count}}', String(values.count))
        .replace('{{seconds}}', String(values.seconds));
    },
  }),
}));
let renderer: ReactTestRenderer | undefined;
const bound = new Map<string, { part: NshTranscriptPart; press?: () => void }>();
const bind: NshPartBinding = (_id, key, part, press) => {
  bound.set(key, { part, press });
  return () => {
    bound.delete(key);
  };
};
function render(message: MessageListItem) {
  const { activity } = nshMessageContent(
    message,
    { showsTimestamp: false, showsDisclaimer: false },
    ((key: string) => key) as Translate,
    formatForLocale('zh-CN'),
  );
  const view = <NshMessageParts message={message} activity={activity!} id="turn" bind={bind} />;
  act(() => {
    if (renderer) renderer.update(view);
    else renderer = create(view);
  });
  expect(renderer!.toJSON()).toBeNull();
}
const live: MessageListItem = {
  id: 'turn',
  role: 'assistant',
  status: 'pending',
  data: {
    parts: [
      { type: 'reasoning', state: 'done', text: 'private reasoning' },
      {
        type: 'dynamic-tool',
        toolName: 'library_read_file',
        toolCallId: 'private-id',
        title: 'Read library file',
        state: 'output-error',
        input: { path: '/private/path' },
        errorText: 'private error',
      },
      {
        type: 'dynamic-tool',
        toolName: 'run_js',
        toolCallId: 'script',
        title: 'Run JavaScript',
        state: 'output-available',
        input: { script: 'private code' },
        output: { status: 'ok', value: 'private result' },
      },
      { type: 'reasoning', state: 'streaming', text: 'private next phase' },
    ],
  },
};
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  mockCollapse = true;
  expect(bound.size).toBe(0);
});
test('only binds open groups, using the actual local tool summaries and no host views', () => {
  render(live);
  expect(bound.get('process')?.part).toMatchObject({
    label: '正在处理',
    expanded: true,
    children: ['group:0'],
  });
  expect(bound.get('group:0')?.part).toMatchObject({
    label: '思考中',
    icon: 'brain',
    expanded: false,
    detail: '2 次操作',
  });
  expect(bound.has('activity:0')).toBe(false);
  act(() => bound.get('group:0')!.press!());
  expect(bound.get('activity:0')?.part).toMatchObject({ label: '已深度思考', running: false });
  expect(bound.get('activity:1')?.part).toMatchObject({
    label: '读取文件库文件',
    tone: 'danger',
    detail: '调用错误',
  });
  expect(bound.get('activity:2')?.part).toMatchObject({
    label: '运行 JavaScript',
    tone: 'default',
  });
  expect(bound.get('activity:3')?.part).toMatchObject({ label: '思考中', running: true });
  expect(JSON.stringify([...bound.values()])).not.toMatch(
    /private|Run JavaScript|Read library file/,
  );
  expect(renderer!.toJSON()).toBeNull();
  render({ ...live, status: 'success' });
  expect(bound.size).toBe(1);
  expect(bound.get('process')?.part).toMatchObject({ label: '2 个工具调用', expanded: false });
  act(() => bound.get('process')!.press!());
  expect(bound.get('activity:3')?.part).toMatchObject({
    label: '已深度思考',
    running: false,
    compact: true,
  });
});
test('respects the auto-collapse preference and keeps prior prose and code inside the process', () => {
  mockCollapse = false;
  render({
    ...live,
    status: 'success',
    data: {
      parts: [
        { type: 'text', text: 'First thought' },
        { type: 'data-code', data: { language: 'ts', content: 'const value = 1' } },
        { type: 'text', text: 'Final answer' },
      ],
    },
  });
  expect(bound.get('activity:0')?.part).toMatchObject({ label: 'First thought', kind: 'prose' });
  expect(bound.get('activity:1')?.part.label).toContain('const value = 1');
  expect(bound.has('activity:2')).toBe(false);
  act(() => bound.get('process')!.press!());
  expect(bound.size).toBe(1);
});

test('earlier OpenUI blocks are summaries, even when tools split them from the final answer', () => {
  mockCollapse = false;
  render({
    ...live,
    status: 'success',
    data: {
      parts: [
        {
          type: 'text',
          text: 'Before\n\n~~~openui-lang\nroot = Card("Travel", [total])\ntotal = Metric("Price",900)\n~~~',
        },
        { type: 'data-code', data: { language: 'ts', content: 'const value = 1' } },
        { type: 'text', text: 'After' },
      ],
    },
  });
  const label = bound.get('activity:0')?.part.label;
  expect(label).toContain('Travel');
  expect(label).not.toMatch(/openui-lang|root = Card/);
});

test('skips empty reasoning while keeping the marker for locally stored text', () => {
  mockCollapse = false;
  render({
    ...live,
    status: 'success',
    data: {
      parts: [
        { type: 'reasoning', state: 'done', text: '' },
        {
          type: 'reasoning',
          state: 'done',
          text: '',
          providerMetadata: { cherry: { hasText: true } },
        },
        { type: 'text', text: 'Answer' },
      ],
    },
  });
  expect(bound.has('activity:0')).toBe(false);
  expect(bound.get('activity:1')?.part.label).toBe('已深度思考');
});
