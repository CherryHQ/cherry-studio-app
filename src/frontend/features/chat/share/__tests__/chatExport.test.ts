import type { AgentMessageView } from '@/shared/contracts/agent';
import { DOCUMENT_EXPORT_MAX_SECTIONS } from '@/shared/contracts/documentExport';
import { messageTranslationText } from '@/shared/utils/messageTranslation';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { prepareChatExport } from '../prepareChatExport';
import {
  replaceChatCitations,
  toChatExportDocument,
  type ChatExportOptions,
} from '../toChatExportDocument';

const options: ChatExportOptions = {
  title: 'Conversation',
  labels: {
    user: 'You',
    assistant: 'Assistant',
    sources: (count) => `${count} sources`,
    file: 'File',
    status: 'Status',
    translation: (language) => `Translation (${language})`,
    messageStatuses: {
      pending: 'Pending',
      streaming: 'Streaming',
      success: 'Success',
      error: 'Failed',
      cancelled: 'Cancelled',
      interrupted: 'Interrupted',
    },
  },
};
function message(
  id: string,
  role: 'user' | 'assistant',
  parts: AgentMessageView['parts'],
): AgentMessageView {
  return {
    id,
    role,
    parts,
    sessionId: 'session',
    turnId: 'turn',
    status: 'success',
    createdAt: '2026-09-11T00:00:00.000Z',
    updatedAt: '2026-09-11T00:00:00.000Z',
    stats: null,
    modelId: null,
    inferenceSnapshot: null,
  };
}
const answer = message('b', 'assistant', [
  { id: 'early', type: 'text', text: 'Let me check.', state: 'done' },
  { id: 'reason', type: 'reasoning', text: 'Private reasoning', state: 'done' },
  { id: 'final', type: 'text', text: 'Final answer', state: 'done' },
  {
    id: 'file',
    type: 'file',
    fileEntryId: '00000000-0000-4000-8000-000000000001',
    mediaType: 'image/png',
    filename: 'Photo',
    purpose: 'artifact',
  },
]);
const question = message('a', 'user', [
  { id: 'question', type: 'text', text: 'Question?', state: 'done' },
]);

test('expanded translations follow only selected messages, without exporting reasoning', () => {
  const document = toChatExportDocument([question, answer], {
    ...options,
    translations: {
      b: {
        sourceHash: sha256HexOfText(messageTranslationText(answer.parts)!),
        language: 'zh-CN',
        content: '当前语言译文',
      },
      unselected: { sourceHash: 'a'.repeat(64), language: 'fr-FR', content: 'Unselected' },
    },
  });
  expect(document.sections).toHaveLength(2);
  expect(JSON.stringify(document.sections[1])).toContain('当前语言译文');
  expect(JSON.stringify(document.sections[0])).not.toContain('当前语言译文');
  expect(JSON.stringify(document)).not.toContain('Unselected');
  expect(JSON.stringify(document)).not.toContain('Private reasoning');
});

test('saved translations stay out of sharing when folded, and stale translations never accompany changed text', () => {
  const saved: AgentMessageView = {
    ...answer,
    translations: {
      sourceHash: sha256HexOfText(messageTranslationText(answer.parts)!),
      results: {
        'zh-CN': { content: '中文缓存', createdAt: 1 },
        'fr-FR': { content: 'French cache', createdAt: 2 },
      },
    },
  };
  expect(JSON.stringify(toChatExportDocument([saved], options))).not.toContain('中文缓存');
  const changed = {
    ...answer,
    parts: [{ id: 'new', type: 'text' as const, text: 'Changed', state: 'done' as const }],
  };
  const document = toChatExportDocument([changed], {
    ...options,
    translations: {
      b: { sourceHash: saved.translations!.sourceHash, language: 'zh-CN', content: '旧译文' },
    },
  });
  expect(JSON.stringify(document)).not.toContain('旧译文');
  expect(JSON.stringify(document)).toContain('Changed');
});

test('exports native citations and preserves the final answer before source metadata', () => {
  const native = message('native', 'assistant', [
    { id: 'answer', type: 'text', text: 'Answer [cite:native-1]', state: 'done' },
    {
      id: 'source',
      type: 'source-url',
      sourceId: 'native-1',
      title: 'A',
      url: 'https://example.com/a',
    },
    {
      id: 'suggestions',
      type: 'data-search-suggestions',
      data: { html: '<div>Suggestions</div>' },
    },
  ]);
  expect(toChatExportDocument([native], options).sections[0].blocks).toEqual([
    { kind: 'markdown', source: 'Answer [1](<https://example.com/a>)' },
    {
      kind: 'links',
      summary: '1 sources',
      items: [{ label: '1. A', url: 'https://example.com/a' }],
    },
  ]);
});

test('disabling process includes the final answer and files but excludes earlier process text', () => {
  const document = toChatExportDocument([question, answer], options);
  expect(document.sections.map((section) => section.heading)).toEqual(['You', 'Assistant']);
  expect(document.sections[1].blocks).toEqual([
    { kind: 'markdown', source: 'Final answer' },
    { kind: 'image', assetId: 'b:file', alt: 'Photo' },
  ]);
  expect(JSON.stringify(document)).not.toContain('Private reasoning');
  expect(document.assets?.['b:file']).toEqual({
    kind: 'managed-file',
    fileEntryId: '00000000-0000-4000-8000-000000000001',
  });
});

test('answers carry the resolved agent avatar and their own model; questions stay plain bubbles', () => {
  const fallbackDoc = toChatExportDocument(
    [question, { ...answer, modelName: 'GPT-5' }, { ...answer, id: 'c' }],
    options,
  );
  expect(fallbackDoc.sections[0]).not.toHaveProperty('avatar');
  expect(fallbackDoc.sections[1]).toMatchObject({
    avatar: { kind: 'cherry-ip', outfit: 'mochi', color: 'cherry' },
    model: 'GPT-5',
  });
  expect(fallbackDoc.sections[2]).toMatchObject({
    avatar: { kind: 'cherry-ip', outfit: 'mochi', color: 'cherry' },
  });
  expect(fallbackDoc.sections[2]).not.toHaveProperty('model');
  expect(fallbackDoc.header?.avatar).toEqual({
    kind: 'cherry-ip',
    outfit: 'mochi',
    color: 'cherry',
  });

  const emojiDoc = toChatExportDocument([question, answer], {
    ...options,
    assistantAvatar: { kind: 'emoji', value: '🤖' },
  });
  expect(emojiDoc.sections[1]).toMatchObject({ avatar: '🤖' });
  expect(emojiDoc.header?.avatar).toBe('🤖');

  const presetDoc = toChatExportDocument([question, answer], {
    ...options,
    assistantAvatar: { kind: 'cherry-ip', outfit: 'whale', color: 'cobalt' },
  });
  expect(presetDoc.sections[1]).toMatchObject({
    avatar: { kind: 'cherry-ip', outfit: 'whale', color: 'cobalt' },
  });
  expect(presetDoc.header?.avatar).toEqual({
    kind: 'cherry-ip',
    outfit: 'whale',
    color: 'cobalt',
  });

  const imageDoc = toChatExportDocument([question, answer, { ...answer, id: 'c' }], {
    ...options,
    assistantAvatar: { kind: 'image', base64: 'QUFBQQ==' },
  });
  expect(imageDoc.assets?.['assistant-avatar']).toEqual({
    kind: 'prepared-image',
    base64: 'QUFBQQ==',
  });
  expect(imageDoc.header?.avatar).toEqual({ kind: 'image', assetId: 'assistant-avatar' });
  expect(imageDoc.sections[1]).toMatchObject({
    avatar: { kind: 'image', assetId: 'assistant-avatar' },
  });
  expect(imageDoc.sections[2]).toMatchObject({
    avatar: { kind: 'image', assetId: 'assistant-avatar' },
  });

  // Remote protocol allows agent names up to 4096 chars; header.title truncates safely to <= 256 UTF-16 units.
  const longAssistant = `${'A'.repeat(255)}🍒Tail`;
  const longNameDoc = toChatExportDocument([question, answer], {
    ...options,
    labels: { ...options.labels, assistant: longAssistant },
  });
  expect(longNameDoc.header?.title).toBe('A'.repeat(255));
  expect(longNameDoc.header?.title.length).toBeLessThanOrEqual(256);
});

test('process, reasoning and intermediate prose never enter the share document', () => {
  const document = toChatExportDocument([answer], options);
  expect(JSON.stringify(document)).not.toContain('Private reasoning');
  expect(JSON.stringify(document)).not.toContain('Let me check.');
  expect(document.sections[0].blocks.some((block) => block.kind === 'details')).toBe(false);
  expect(document.sections[0].metadata).toEqual([]);
});

test('generated images retain transcript order and their invented preview references are omitted', () => {
  const id = '00000000-0000-4000-8000-000000000002';
  const reference = `![三国名将阵营图](https://preview.cherry.ai/${id})`;
  const text = `${reference}\n\n这张图将三国名将按 **蜀汉 / 曹魏 / 东吴 + 吕布** 四大板块布局。`;
  const generated = message('generated', 'assistant', [
    {
      id: 'image',
      type: 'file',
      fileEntryId: id,
      mediaType: 'image/png',
      filename: '三国名将阵营图',
      purpose: 'artifact',
    },
    { id: 'explanation', type: 'text', text, state: 'done' },
  ]);

  const document = toChatExportDocument([generated], options);

  expect(document.sections[0].blocks).toEqual([
    { kind: 'image', assetId: 'generated:image', alt: '三国名将阵营图' },
    { kind: 'markdown', source: '这张图将三国名将按 **蜀汉 / 曹魏 / 东吴 + 吕布** 四大板块布局。' },
  ]);
  expect(JSON.stringify(document)).not.toContain('preview.cherry.ai');
  expect(generated.parts[1]).toMatchObject({ text });

  const withTrailingReference = {
    ...generated,
    parts: [
      ...generated.parts,
      { id: 'duplicate', type: 'text' as const, text: reference, state: 'done' as const },
    ],
  };
  expect(toChatExportDocument([withTrailingReference], options).sections[0].blocks).toEqual(
    document.sections[0].blocks,
  );
});

test('only duplicate standalone image references are removed, preserving code and unrelated images', () => {
  const id = '00000000-0000-4000-8000-000000000003';
  const reference = `![Generated](https://preview.cherry.ai/${id})`;
  const preserved = `\`\`\`markdown\n${reference}\n\`\`\`\n\n![Other](https://example.com/photo.png)`;
  const generated = message('generated', 'assistant', [
    {
      id: 'image',
      type: 'file',
      fileEntryId: id,
      mediaType: 'image/png',
      filename: 'Generated',
      purpose: 'artifact',
    },
    { id: 'explanation', type: 'text', text: `${reference}\n\n${preserved}`, state: 'done' },
  ]);
  expect(toChatExportDocument([generated], options).sections[0].blocks[1]).toEqual({
    kind: 'markdown',
    source: preserved,
  });
});

test('reasoning after text is still process rather than a final answer', () => {
  const unfinishedAnswer = message('c', 'assistant', answer.parts.slice(0, 2));
  expect(toChatExportDocument([unfinishedAnswer], options).sections[0].blocks).toEqual([]);
});

test('exports only selected messages in reading order, not selection order', async () => {
  const laterAnswer = { ...answer, id: 'd', turnId: 'second-turn' };
  const laterQuestion = { ...question, id: 'c', turnId: 'second-turn' };
  const readPage = jest.fn(async () => ({ items: [laterAnswer, laterQuestion, answer, question] }));
  const messages = await loadChatExportMessages(
    ['d', 'a', 'd'],
    readPage,
    new AbortController().signal,
  );
  expect(messages).toEqual([question, laterAnswer]);
  expect(toChatExportDocument(messages, options).sections.map((section) => section.id)).toEqual([
    'a',
    'd',
  ]);
});

test('selecting an answer does not implicitly include its same-turn question', async () => {
  await expect(
    loadChatExportMessages(
      ['b'],
      async () => ({ items: [answer, question] }),
      new AbortController().signal,
    ),
  ).resolves.toEqual([answer]);
});

test('resolves selected IDs in one bounded read without scanning intervening history', async () => {
  const readPage = jest.fn(async () => ({ items: [answer, question] }));
  await expect(
    loadChatExportMessages(['b', 'a', 'b'], readPage, new AbortController().signal),
  ).resolves.toEqual([question, answer]);
  expect(readPage).toHaveBeenCalledTimes(1);
  expect(readPage).toHaveBeenCalledWith({ ids: ['b', 'a'] });
});

test.each(['pending', 'streaming'] as const)(
  'rejects a selected %s message instead of sharing a subset',
  async (status) => {
    await expect(
      loadChatExportMessages(
        ['a', 'b'],
        async () => ({ items: [{ ...answer, status }, question] }),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'unsettled' });
  },
);

test('rejects missing or system message selections', async () => {
  for (const items of [[answer], [answer, { ...question, role: 'system' as const }]]) {
    await expect(
      loadChatExportMessages(['a', 'b'], async () => ({ items }), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'missing' });
  }
});

test('rejects empty and oversized selections before loading history', async () => {
  const readPage = jest.fn();
  await expect(
    loadChatExportMessages([], readPage, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'empty' });
  await expect(
    loadChatExportMessages(
      Array.from({ length: DOCUMENT_EXPORT_MAX_SECTIONS + 1 }, (_, index) => String(index)),
      readPage,
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: 'size-limit' });
  expect(readPage).not.toHaveBeenCalled();
});

test('admits the document selection limit without truncation', async () => {
  const history = Array.from({ length: DOCUMENT_EXPORT_MAX_SECTIONS }, (_, index) => ({
    ...question,
    id: `message-${index}`,
  }));
  const messages = await loadChatExportMessages(
    history.map((message) => message.id),
    async () => ({ items: history }),
    new AbortController().signal,
  );
  expect(messages).toEqual(history.toReversed());
  expect(toChatExportDocument(messages, options).sections).toHaveLength(history.length);
  expect(() => toChatExportDocument([...messages, answer], options)).toThrow('size-limit');
});

test('cancellation prevents starting the selected-ID read or using its result', async () => {
  const controller = new AbortController();
  const readPage = jest.fn(async () => {
    controller.abort();
    return { items: [answer, question] };
  });
  await expect(
    loadChatExportMessages(['a', 'b'], readPage, controller.signal),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(readPage).toHaveBeenCalledTimes(1);
  readPage.mockClear();
  await expect(
    loadChatExportMessages(['a', 'b'], readPage, controller.signal),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(readPage).not.toHaveBeenCalled();
});

test('a failed selected-ID read rejects the export', async () => {
  const failure = new Error('History unavailable');
  const readPage = jest.fn().mockRejectedValueOnce(failure);
  await expect(
    loadChatExportMessages(['a', 'b'], readPage, new AbortController().signal),
  ).rejects.toBe(failure);
});

test('citations become portable links without rewriting fenced, inline or escaped code examples', () => {
  const source = '[cite:one]\n\n~~~md\n[cite:one]\n~~~\n\n`` `[cite:one]` `` and \\[cite:one]';
  const result = replaceChatCitations(
    source,
    new Map([['one', { title: 'Source', url: 'https://example.com/' }]]),
  );
  expect(result).toBe(
    '[1](<https://example.com/>)\n\n~~~md\n[cite:one]\n~~~\n\n`` `[cite:one]` `` and \\[cite:one]',
  );
});

test('multiline inline code and quoted fences retain citation examples', () => {
  const code = '`code\n[cite:one]`\n\n> ```md\n> [cite:one]\n> ```\n\n';
  expect(
    replaceChatCitations(
      `${code}[cite:one]`,
      new Map([['one', { title: 'Source', url: 'https://example.com/' }]]),
    ),
  ).toBe(`${code}[1](<https://example.com/>)`);
});

async function loadChatExportMessages(
  ids: readonly string[],
  readPage: (query: { ids: string[] }) => Promise<{ items: AgentMessageView[] }>,
  signal: AbortSignal,
) {
  const snapshot = await prepareChatExport(
    {
      prepareSelection: async (selected) => {
        const page = await readPage({ ids: [...selected] });
        return {
          messages: page.items.filter((message) => selected.includes(message.id)).toReversed(),
        };
      },
    },
    ids,
    signal,
  );
  return snapshot.messages;
}

test('remote snapshots share confirmed citations and ordered image bytes without managed file IDs', () => {
  const document = toChatExportDocument(
    [
      {
        id: 'remote-answer',
        role: 'assistant',
        status: 'success',
        stats: null,
        parts: [
          {
            type: 'prepared-file',
            id: 'picture',
            filename: 'Remote.png',
            mediaType: 'image/png',
            base64: 'aW1hZ2U=',
          },
          { type: 'text', id: 'final', state: 'done', text: 'Answer [cite:earlier]' },
        ],
        citationSources: [{ id: 'earlier', title: 'Earlier source', url: 'https://example.com' }],
      },
    ],
    options,
  );
  expect(document.assets?.['remote-answer:picture']).toEqual({
    kind: 'prepared-image',
    base64: 'aW1hZ2U=',
  });
  expect(document.sections[0].blocks.slice(0, 2)).toEqual([
    { kind: 'image', assetId: 'remote-answer:picture', alt: 'Remote.png' },
    { kind: 'markdown', source: 'Answer [1](<https://example.com/>)' },
  ]);
  expect(JSON.stringify(document)).not.toContain('fileEntryId');
});

test('retains an unavailable-image placeholder when a prepared image has no bytes', () => {
  const document = toChatExportDocument(
    [
      {
        id: 'remote-answer',
        role: 'assistant',
        status: 'success',
        stats: null,
        parts: [
          {
            type: 'prepared-file',
            id: 'picture',
            filename: 'MetadataOnly.png',
            mediaType: 'image/png',
          },
          { type: 'text', id: 'final', state: 'done', text: 'Answer text' },
        ],
      },
    ],
    options,
  );
  expect(document.assets).toEqual({});
  expect(document.sections[0].blocks).toEqual([
    { kind: 'image', assetId: 'remote-answer:picture', alt: 'MetadataOnly.png' },
    { kind: 'markdown', source: 'Answer text' },
  ]);
});

test('keeps exported translation citations aligned with original answer and sources numbering', () => {
  const originalText = 'First [cite:src-a], then [cite:src-b].';
  const translationText = '先出现 [cite:src-b]，再出现 [cite:src-a]。';
  const document = toChatExportDocument(
    [
      {
        id: 'translated-answer',
        role: 'assistant',
        status: 'success',
        stats: null,
        parts: [{ type: 'text', id: 'final', state: 'done', text: originalText }],
        citationSources: [
          { id: 'src-a', title: 'Source A', url: 'https://a.example' },
          { id: 'src-b', title: 'Source B', url: 'https://b.example' },
        ],
      },
    ],
    {
      ...options,
      translations: {
        'translated-answer': {
          language: 'zh-CN',
          content: translationText,
          sourceHash: sha256HexOfText(originalText),
        },
      },
    },
  );
  expect(document.sections[0].blocks).toEqual([
    {
      kind: 'markdown',
      source: 'First [1](<https://a.example/>), then [2](<https://b.example/>).',
    },
    {
      kind: 'links',
      summary: '2 sources',
      items: [
        { label: '1. Source A', url: 'https://a.example' },
        { label: '2. Source B', url: 'https://b.example' },
      ],
    },
    {
      kind: 'markdown',
      source:
        '---\n\n### Translation (zh-CN)\n\n先出现 [2](<https://b.example/>)，再出现 [1](<https://a.example/>)。',
    },
  ]);
});

test('sharing a remote message omits translations from an older revision even when prose matches', () => {
  const document = toChatExportDocument([{ ...answer, revision: '2' }], {
    ...options,
    translations: {
      b: {
        revision: '1',
        sourceHash: sha256HexOfText(messageTranslationText(answer.parts)!),
        language: 'zh-CN',
        content: '旧版本译文',
      },
    },
  });
  expect(JSON.stringify(document)).not.toContain('旧版本译文');
});

test('exports scheduled-run-report delivery markers using the formatted task label', () => {
  const marker = message('marker-1', 'user', [
    {
      id: 'part-1',
      type: 'data-scheduled-run-report',
      data: {
        taskId: 'task-1',
        taskName: 'Morning Digest',
        runId: 'run-1',
        firedAt: '2026-09-11T08:00:00.000Z',
      },
    },
  ]);

  const document = toChatExportDocument([marker], {
    ...options,
    labels: {
      ...options.labels,
      scheduledTask: (name) => (name ? `Scheduled task: ${name}` : 'Scheduled task update'),
    },
  });

  expect(document.sections[0].blocks).toEqual([
    { kind: 'text', text: 'Scheduled task: Morning Digest' },
  ]);
});
