import type { TFunction } from 'i18next';

import type { MessageListItem } from '@/frontend/components/Message';

import { createNshRowProjector } from '../nshRows';

const project = createNshRowProjector(((key: string) => key) as unknown as TFunction);

test('sends summary labels and source numbers without process text, tool payloads or private URLs', () => {
  const row = project(
    {
      id: 'a',
      role: 'assistant',
      status: 'success',
      agentSessionId: 'private-session',
      data: {
        parts: [
          { type: 'text', text: 'private narration' },
          { type: 'reasoning', text: 'private reasoning' },
          {
            type: 'dynamic-tool',
            toolCallId: 'call',
            toolName: 'read',
            state: 'output-available',
            input: { path: 'private' },
            output: { body: 'private tool result' },
          },
          { type: 'text', text: 'Final **result** [cite:s1]' },
          { type: 'source-url', sourceId: 's1', url: 'https://example.com/private' },
          { type: 'file', url: 'file:///private.pdf', mediaType: 'application/pdf' },
        ],
      },
    },
    { showDisclaimer: true },
  );
  expect(row).toEqual({
    id: 'a',
    role: 'assistant',
    pending: false,
    text: 'Final **result** [❶](#cherry-source-1)',
    details: false,
    meta: {
      processTitle: 'chat.process.toolCalls',
      process: [
        { index: 0, label: 'chat.process.title' },
        { index: 1, label: 'chat.reasoningStatus.thought', reasoning: true },
        { index: 2, label: 'chat.builtinTool.file.read', status: 'backgroundActivity.completed' },
      ],
      sources: 'chat.sources.title',
      files: [{ index: 5, label: 'chat.media.file', image: false }],
    },
    footer: 'chat.input.disclaimer',
  });
  expect(JSON.stringify(row)).not.toContain('private');
});

test('keeps the whole card reply in React even when presentation options change', () => {
  const message: MessageListItem = {
    id: 'card',
    role: 'assistant',
    status: 'success',
    data: {
      parts: [
        { type: 'text', text: 'Before\n\n~~~openui-lang\nroot = Card("Private", [])\n~~~\nAfter' },
      ],
    },
  };
  const slot = project(message);
  expect(slot).toEqual({
    id: 'card',
    role: 'assistant',
    text: '',
    pending: false,
    details: false,
    meta: { inline: true },
  });
  expect(project(message, { showDisclaimer: true })).toBe(slot);
  const edited = { ...message, data: { parts: [{ type: 'text' as const, text: 'Normal reply' }] } };
  expect(project(edited).text).toBe('Normal reply');
  expect(project(edited).meta?.inline).toBeUndefined();
});

test('keeps user input literal, exposes an indexed image without a URI and reuses unchanged rows', () => {
  const message: MessageListItem = {
    id: 'q',
    role: 'user',
    status: 'success',
    data: {
      parts: [
        { type: 'text', text: '**text** [cite:s1]' },
        { type: 'file', mediaType: 'image/png', url: 'file:///private.png' },
      ],
    },
  };
  const row = project(message);
  expect(row).toEqual({
    id: 'q',
    role: 'user',
    text: '**text** [cite:s1]',
    pending: false,
    details: false,
    meta: { files: [{ index: 1, image: true, label: 'chat.attachments.image' }] },
  });
  expect(project(message)).toBe(row);
});

test('does not render provider data or create a details button for ordinary text metadata', () => {
  const row = project({
    id: 'a',
    role: 'assistant',
    status: 'success',
    data: {
      parts: [
        { type: 'text', text: 'Answer', providerMetadata: { provider: { trace: 'private' } } },
      ],
    },
  });
  expect(row).toEqual({
    id: 'a',
    role: 'assistant',
    text: 'Answer',
    pending: false,
    details: false,
  });
});

test('shows pending and terminal state even without an answer and moves the disclaimer', () => {
  const pending: MessageListItem = { id: 'a', role: 'assistant', status: 'pending', data: {} };
  expect(project(pending)).toMatchObject({
    status: 'chat.backgroundReply.thinking',
    pending: true,
  });
  const stopped: MessageListItem = { ...pending, status: 'paused' };
  expect(project(stopped, { showDisclaimer: true })).toMatchObject({
    status: 'chat.message.stopped',
    footer: 'chat.input.disclaimer',
  });
  expect(project(stopped).footer).toBeUndefined();
  expect(project({ ...pending, status: 'error' })).toMatchObject({
    status: 'chat.backgroundReply.failed',
    details: true,
  });
});

test('projects model, timestamp, typed failure and permission without provider diagnostics', () => {
  const message: MessageListItem = {
    id: 'a',
    role: 'assistant',
    status: 'error',
    modelName: 'Model A',
    createdAt: '2026-01-02T08:00:00',
    data: {
      parts: [
        {
          type: 'data-error',
          data: {
            code: 'EXECUTION_FAILED',
            message: 'private diagnostic',
            reasonCode: 'auth',
            retryable: false,
            source: { layer: 'provider', code: 'invalid_api_key' },
          },
        },
      ],
    },
  };
  const policy = { showsTimestamp: true, showsDisclaimer: false, canRetry: true };
  const row = project(message, { state: policy });
  expect(row).toMatchObject({
    status: 'chat.errorPart.reason.auth',
    details: true,
    meta: {
      model: 'Model A',
      time: expect.stringContaining('08:00'),
      failed: true,
      canRetry: true,
    },
  });
  expect(JSON.stringify(row)).not.toContain('private');
  expect(project(message, { state: policy })).toBe(row);
  expect(
    project(message, { state: { ...policy, canRetry: false } }).meta?.canRetry,
  ).toBeUndefined();
});

test('does not lose structured code or mistake it for a hidden process step', () => {
  const row = project({
    id: 'a',
    role: 'assistant',
    status: 'success',
    data: {
      parts: [
        { type: 'data-code', data: { content: 'print(1)', language: 'python' } },
        { type: 'text', text: 'Finished' },
      ],
    },
  });
  expect(row.text).toBe('```python\nprint(1)\n```\n\nFinished');
  expect(row.meta?.process).toBeUndefined();
  expect(row.details).toBe(false);
});

test('keeps original citation numbering in a reordered translation and drops hidden text', () => {
  const message: MessageListItem = {
    id: 'a',
    role: 'assistant',
    status: 'success',
    data: {
      parts: [
        { type: 'text', text: 'First [cite:s1] then [cite:s2]' },
        { type: 'source-url', sourceId: 's1', url: 'https://first.test/' },
        { type: 'source-url', sourceId: 's2', url: 'https://second.test/' },
      ],
    },
  };
  const translated = {
    status: 'success' as const,
    content: '二 [cite:s2] 一 [cite:s1]',
    translations: {},
    visible: true,
  };
  const row = project(message, { translation: translated });
  expect(row.meta?.translation?.text).toBe('二 [❷](#cherry-source-2) 一 [❶](#cherry-source-1)');
  expect(
    project(message, { translation: { ...translated, visible: false } }).meta?.translation,
  ).toEqual({ title: 'chat.translation.show', visible: false, text: '' });
  expect(
    project(message, { translation: { ...translated, status: 'cancelled' } }).meta?.translation
      ?.feedback,
  ).toBe('chat.translation.cancelled');
});

test('attaches only the visible managed thumbnail and withdraws it without leaking a path or ID', () => {
  const id = '0191723b-c000-7455-8561-b4b4fb8cc300';
  const message: MessageListItem = {
    id: 'q',
    role: 'user',
    status: 'success',
    data: {
      parts: [
        {
          type: 'file',
          url: 'file:///private.png',
          mediaType: 'image/png',
          filename: 'Chart.png',
          providerMetadata: { cherry: { fileEntryId: id } },
        },
      ],
    },
  };
  const image = 'data:image/webp;base64,dGVzdA==';
  const row = project(message, { thumbnails: { [id]: image } });
  expect(row.meta?.files?.[0].thumbnail).toBe(image);
  expect(JSON.stringify(row)).not.toContain('private');
  expect(JSON.stringify(row)).not.toContain(id);
  expect(project(message).meta?.files?.[0].thumbnail).toBeUndefined();
});

test('uses the built-in capability for the title and preparation status of an aliased tool', () => {
  const tool = {
    type: 'dynamic-tool' as const,
    toolCallId: 'call',
    toolName: 'write_file_alias',
    toolRef: { source: 'builtin' as const, capabilityId: 'write_file' as const },
    state: 'input-streaming' as const,
    input: {},
  };
  const row = project({
    id: 'a',
    role: 'assistant',
    status: 'pending',
    data: { parts: [tool] },
  });
  expect(row.meta?.process).toEqual([
    { index: 0, label: 'chat.builtinTool.file.write', status: 'chat.builtinTool.file.generating' },
  ]);
});

test('shows the active nested call but keeps arguments and raw results in the app', () => {
  const tool = {
    type: 'dynamic-tool' as const,
    toolCallId: 'call',
    toolName: 'run_js',
    state: 'input-available' as const,
    input: {},
    progress: {
      calls: [
        {
          id: 'nested',
          name: 'custom',
          title: 'Review rows',
          args: 'private input',
          status: 'running' as const,
        },
      ],
    },
  };
  const message: MessageListItem = {
    id: 'a',
    role: 'assistant',
    status: 'pending',
    data: { parts: [tool] },
  };
  const row = project(message);
  expect(row.meta?.process).toEqual([
    { index: 0, label: 'Review rows', status: 'chat.tool.running' },
  ]);
  expect(JSON.stringify(row)).not.toContain('private');
  const failed = {
    ...tool,
    state: 'output-available' as const,
    output: { status: 'error', message: 'private error' },
  };
  const settled = project({ ...message, status: 'success', data: { parts: [failed] } });
  expect(settled.meta?.process?.[0].status).toBe('chat.tool.callError');
  expect(JSON.stringify(settled)).not.toContain('private');
});

test('projects only an explicitly provided reasoning excerpt and releases it on collapse', () => {
  const message: MessageListItem = {
    id: 'a',
    role: 'assistant',
    status: 'success',
    data: {
      parts: [
        {
          type: 'reasoning',
          text: '',
          state: 'done',
          providerMetadata: { cherry: { hasText: true, thinkingMs: 1500 } },
        },
        { type: 'text', text: 'Answer' },
      ],
    },
  };
  const expanded = project(message, { previews: { 0: 'First visible lines' } });
  expect(expanded.meta?.process?.[0]).toMatchObject({
    index: 0,
    reasoning: true,
    preview: 'First visible lines',
  });
  expect(expanded.meta?.processTitle).toContain('chat.process.elapsed');
  expect(project(message).meta?.process?.[0].preview).toBeUndefined();
});
