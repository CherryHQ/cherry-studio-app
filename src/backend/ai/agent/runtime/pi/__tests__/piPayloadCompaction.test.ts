import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';
import type { Api, Model } from '@earendil-works/pi-ai';
import { streamSimple as streamChat } from '@earendil-works/pi-ai/api/openai-completions';
import { streamSimple as streamResponses } from '@earendil-works/pi-ai/api/openai-responses';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';
import { MemoryStorage } from '@earendil-works/pi-durable';

import {
  runtimeLane,
  type RuntimeDurableSubmission,
  type RuntimeExecutionPorts,
} from '../../durableTypes';
import { bindPiStream, resolvePiApiAdapter } from '../piApiAdapters';
import { DEFAULT_MAX_REQUEST_PAYLOAD_BYTES as limit } from '../piCompaction';
import { withPiDeepseekFiles } from '../piDeepseekFiles';
import { PiDurableAgentRuntime } from '../PiDurableAgentRuntime';
import type { PiStreamFn } from '../piModelTypes';
import type { PiProviderDocument } from '../piProviderDocument';
import { emptyAssistantMessage } from '../piStreamEvents';

const reference = { providerId: 'provider', modelId: 'wire-model' };
const wire: Model<'openai-completions'> = {
  api: 'openai-completions',
  provider: reference.providerId,
  id: reference.modelId,
  name: 'Large context model',
  baseUrl: 'https://provider.test/v1',
  contextWindow: 1_000_000,
  maxTokens: 64_000,
  input: ['text', 'image'],
  reasoning: false,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

const lane = runtimeLane('session-2135');
const configuration = { model: reference, instructions: 'Help.', options: {}, tools: [] };

function chatReply(text: string) {
  const chunk = { choices: [{ index: 0, delta: { content: text }, finish_reason: 'stop' }] };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function rejected(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

async function fixture(
  respond: (body: string) => Response | Promise<Response> = (body) =>
    chatReply(body.includes('Write a conversation summary') ? 'Retained history' : 'Answer'),
  maxRequestPayloadBytes?: number,
) {
  const sent: string[] = [];
  const streamFn = await bindPiStream(
    {
      ...resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS),
      loadStreamSimple: async () => streamChat as PiStreamFn,
    },
    {
      fetch: async (_url, init) => {
        const body = String(init?.body);
        sent.push(body);
        return respond(body);
      },
      apiKey: 'fixture',
      shouldStream: true,
      headers: {},
      maxRetries: 0,
      maxTokens: wire.maxTokens,
    },
  );
  return { runtime: await startRuntime(wire, streamFn, maxRequestPayloadBytes), sent };
}

async function startRuntime(
  model: Model<Api>,
  streamFn: PiStreamFn,
  maxRequestPayloadBytes?: number,
) {
  const runtime = new PiDurableAgentRuntime(
    {
      preflightModel: () => ({
        contextWindow: model.contextWindow,
        maxInputTokens: model.contextWindow,
        maxOutputTokens: model.maxTokens,
        inputModalities: ['text', 'image'],
        supportsTools: true,
      }),
      resolveModel: () => ({
        model,
        streamFn,
        defaultThinkingLevel: 'off',
        redactionValues: [],
        supportsTools: true,
        usageContext: {
          providerId: reference.providerId,
          providerName: null,
          modelId: reference.modelId,
          modelName: model.name,
          pricingSnapshot: null,
          trustProviderReportedCost: false,
          reportedCostCurrency: null,
          credentialReceipt: { attribution: 'unknown' },
        },
      }),
    },
    async () => new MemoryStorage(),
    { maxRequestPayloadBytes },
  );
  const ports: RuntimeExecutionPorts = {
    assertExecutionAllowed: jest.fn(),
    resolveTool: jest.fn(),
    requestApproval: jest.fn(),
    admitArtifacts: jest.fn(),
    recordUsage: jest.fn(),
  };
  await runtime.initialize({ close: async () => {} } as never, ports);
  await runtime.ensureConversation({ lane, revision: 0, configuration });
  return runtime;
}

function image(marker: string, size: number): RuntimeDurableSubmission['input'][number] {
  return {
    type: 'file',
    mediaType: 'image/png',
    uri: `data:image/png;base64,${marker.repeat(Math.floor((size * 1024 * 1024) / 4) * 4)}`,
  };
}

async function submitAndWait(
  runtime: PiDurableAgentRuntime,
  text: string,
  target = lane,
  parts: RuntimeDurableSubmission['input'] = [],
) {
  const settled = Promise.withResolvers<void>();
  const observation = await runtime.observe(target, (event) => {
    if (
      event.type === 'turn.updated' &&
      event.turn.identity.requestId === text &&
      (event.turn.status === 'completed' || event.turn.status === 'failed')
    )
      settled.resolve();
  });
  try {
    await runtime.submit(target, {
      requestId: text,
      turnId: `turn-${text}`,
      userMessageId: `user-${text}`,
      assistantMessageId: `answer-${text}`,
      createdAt: 1,
      input: [{ type: 'text', text }, ...parts],
      metadata: {},
    });
    await settled.promise;
    return (await runtime.message(target, `answer-${text}`))!.turn;
  } finally {
    await observation.unsubscribe();
  }
}

const isSummaryRequest = (body: string) => body.includes('Write a conversation summary');
const summaryRequests = (sent: string[]) => sent.filter(isSummaryRequest);

describe('Pi request payload compaction', () => {
  test('drops the older 3.09 MiB image and sends the rebuilt request with the current 0.95 MiB image', async () => {
    const { runtime, sent } = await fixture();
    try {
      expect((await submitAndWait(runtime, 'First image', lane, [image('A', 3.09)])).status).toBe(
        'completed',
      );
      expect(
        (await submitAndWait(runtime, 'Current question', lane, [image('B', 0.95)])).status,
      ).toBe('completed');

      expect(summaryRequests(sent)).toHaveLength(1);
      expect(Buffer.byteLength(sent[0]!, 'utf8')).toBeGreaterThan(3 * 1024 * 1024);
      expect(Buffer.byteLength(sent.at(-1)!, 'utf8')).toBeLessThan(limit);
      expect(sent.at(-1)).toContain('Retained history');
      expect(sent.at(-1)).toContain('Current question');
      expect(sent.at(-1)).toContain('data:image/png;base64,BBBB');
      expect(sent.at(-1)).not.toContain('data:image/png;base64,AAAA');
      expect(sent).toHaveLength(3);
    } finally {
      await runtime.close();
    }
  });

  test('escalates when the recent turn and current input still exceed the local wire limit', async () => {
    const { runtime, sent } = await fixture((body) => {
      if (!isSummaryRequest(body)) return chatReply('Answer');
      return chatReply(body.includes('Mild summary') ? 'Aggressive summary' : 'Mild summary');
    });
    try {
      expect((await submitAndWait(runtime, 'Old image', lane, [image('A', 2.5)])).status).toBe(
        'completed',
      );
      expect((await submitAndWait(runtime, 'Recent image', lane, [image('B', 0.85)])).status).toBe(
        'completed',
      );
      expect((await submitAndWait(runtime, 'Current image', lane, [image('C', 3.25)])).status).toBe(
        'completed',
      );

      const summaries = summaryRequests(sent);
      expect(summaries).toHaveLength(2);
      expect(summaries[0]).toContain('Old image');
      expect(summaries[0]).not.toContain('Recent image');
      expect(summaries[1]).toContain('Mild summary');
      expect(summaries[1]).toContain('Recent image');
      expect(summaries[1]).not.toContain('Old image');
      expect(summaries.every((body) => !body.includes('Current image'))).toBe(true);

      const rebuilt = sent.at(-1)!;
      expect(rebuilt).toContain('Aggressive summary');
      expect(rebuilt).toContain('Current image');
      expect(rebuilt).toContain('data:image/png;base64,CCCC');
      expect(rebuilt).not.toMatch(/Mild summary|Old image|Recent image|base64,(?:AAAA|BBBB)/);
      expect(sent.filter((body) => body.includes('Current image'))).toEqual([rebuilt]);
      expect(sent).toHaveLength(5);
      expect(sent.every((body) => Buffer.byteLength(body, 'utf8') < limit)).toBe(true);
    } finally {
      await runtime.close();
    }
  });

  test.each(['completed', 'failed'] as const)(
    'escalates after an upstream 413 on the mild retry and then settles %s',
    async (status) => {
      const { runtime, sent } = await fixture((body) => {
        if (isSummaryRequest(body)) {
          return chatReply(body.includes('Mild summary') ? 'Aggressive summary' : 'Mild summary');
        }
        if (
          body.includes('Upstream current') &&
          (status === 'failed' || !body.includes('Aggressive summary'))
        ) {
          return body.includes('Mild summary')
            ? rejected(413, 'request_too_large', 'Gateway size limit')
            : rejected(400, 'payload_too_large', 'Gateway size limit');
        }
        return chatReply('Answer');
      });
      try {
        await submitAndWait(runtime, 'Upstream old');
        await submitAndWait(runtime, 'Upstream recent');
        expect((await submitAndWait(runtime, 'Upstream current')).status).toBe(status);

        const summaries = summaryRequests(sent);
        expect(summaries).toHaveLength(2);
        expect(summaries[0]).toContain('Upstream old');
        expect(summaries[0]).not.toContain('Upstream recent');
        expect(summaries[1]).toContain('Mild summary');
        expect(summaries[1]).toContain('Upstream recent');
        const requests = sent.filter((body) => body.includes('Upstream current'));
        expect(requests).toHaveLength(3);
        expect(requests[0]).toContain('Upstream old');
        expect(requests[1]).toContain('Mild summary');
        expect(requests[1]).toContain('Upstream recent');
        expect(requests[2]).toContain('Aggressive summary');
        expect(requests[2]).not.toContain('Upstream recent');
        expect(sent.every((body) => Buffer.byteLength(body, 'utf8') < limit)).toBe(true);
      } finally {
        await runtime.close();
      }
    },
  );

  test('keeps token context overflow to one compaction even when prior history remains', async () => {
    const { runtime, sent } = await fixture((body) => {
      if (isSummaryRequest(body)) return chatReply('Token history summary');
      if (body.includes('Token current')) {
        return rejected(400, 'context_length_exceeded', 'Maximum context length exceeded');
      }
      return chatReply('Answer');
    });
    try {
      await submitAndWait(runtime, 'Token old');
      await submitAndWait(runtime, 'Token recent', lane, [
        { type: 'text', text: 'recent text '.repeat(12_000) },
      ]);
      expect((await submitAndWait(runtime, 'Token current')).status).toBe('failed');
      expect(summaryRequests(sent)).toHaveLength(1);
      expect(sent.filter((body) => body.includes('Token current'))).toHaveLength(2);
      expect(sent.at(-1)).toContain('Token history summary');
      expect(sent.at(-1)).toContain('Token recent');
    } finally {
      await runtime.close();
    }
  });

  test.each([0, 1])(
    'fails an oversized current turn after compacting %i prior turns',
    async (priorTurns) => {
      const { runtime, sent } = await fixture();
      const startedCompaction = jest.fn();
      const observation = await runtime.observe(lane, (event) => {
        if (event.type === 'context.updated' && event.status === 'compacting') startedCompaction();
      });
      try {
        if (priorTurns) await submitAndWait(runtime, 'Older history');
        const turn = await submitAndWait(runtime, 'Still too large', lane, [image('C', 4.01)]);
        expect(turn.status).toBe('failed');
        expect(turn.error?.message).toContain('Request payload too large');
        expect(startedCompaction).toHaveBeenCalledTimes(priorTurns);
        expect(summaryRequests(sent)).toHaveLength(priorTurns);
        expect(sent).toHaveLength(priorTurns * 2);
        expect(sent.every((body) => Buffer.byteLength(body, 'utf8') < limit)).toBe(true);
      } finally {
        await observation.unsubscribe();
        await runtime.close();
      }
    },
  );

  test('scopes overflow recovery to the failed task across sessions sharing a model and across later tasks', async () => {
    const summarizing = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let recovered = false;
    const { runtime, sent } = await fixture(async (body) => {
      if (body.includes('Write a conversation summary')) {
        if (body.includes('A old')) {
          summarizing.resolve();
          await release.promise;
          return chatReply('A summary');
        }
        return chatReply(body.includes('A overflow') ? 'Second A summary' : 'B summary');
      }
      if (
        body.includes('A overflow') ||
        (body.includes('A later') && !body.includes('Second A summary'))
      )
        return rejected(400, 'payload_too_large', 'Gateway size limit');
      if (body.includes('B overflow') && !recovered) {
        recovered = true;
        return rejected(413, 'request_too_large', 'Gateway size limit');
      }
      return chatReply('Answer');
    });
    const other = runtimeLane('same-model-session');
    try {
      await runtime.ensureConversation({ lane: other, revision: 0, configuration });
      await submitAndWait(runtime, 'A old');
      await submitAndWait(runtime, 'B old', other);
      const failed = submitAndWait(runtime, 'A overflow');
      await summarizing.promise;
      expect(await runtime.compactContext(other, new AbortController().signal)).toBe('unchanged');
      expect((await submitAndWait(runtime, 'B ordinary', other)).status).toBe('completed');
      expect(sent.at(-1)).toContain('B old');
      release.resolve();
      expect((await failed).status).toBe('failed');

      expect((await submitAndWait(runtime, 'B overflow', other)).status).toBe('completed');
      expect(sent.at(-1)).toContain('B summary');
      expect(sent.at(-1)).not.toContain('A summary');

      expect((await submitAndWait(runtime, 'A later')).status).toBe('completed');
      expect(sent.at(-1)).toContain('Second A summary');
      expect(summaryRequests(sent)).toHaveLength(3);
    } finally {
      release.resolve();
      await runtime.close();
    }
  });

  test('leaves a prefixed single-image 413 terminal without summarizing history', async () => {
    const { runtime, sent } = await fixture((body) =>
      body.includes('Oversized attachment')
        ? rejected(413, 'image_too_large', 'The image is too large')
        : chatReply('Answer'),
    );
    try {
      await submitAndWait(runtime, 'Older history');
      const turn = await submitAndWait(runtime, 'Oversized attachment');
      expect(turn.status).toBe('failed');
      expect(turn.error?.message).toMatch(/image is too large/i);
      expect(turn.error?.context?.statusCode).toBe(413);
      expect(sent).toHaveLength(2);
    } finally {
      await runtime.close();
    }
  });

  test('chunks oversized summary input and checks the size of every transmitted chunk', async () => {
    const budget = 24_000;
    const { runtime, sent } = await fixture(undefined, budget);
    try {
      for (let index = 0; index < 4; index++) {
        const result = await submitAndWait(runtime, `Chunk ${index}`, lane, [
          { type: 'text', text: 'summary source '.repeat(625) },
        ]);
        expect(result.status).toBe('completed');
      }
      expect(summaryRequests(sent).length).toBeGreaterThan(1);
      for (const body of sent) expect(Buffer.byteLength(body, 'utf8')).toBeLessThan(budget);
    } finally {
      await runtime.close();
    }
  });
});

describe('Pi serialized request limit', () => {
  async function responses(
    fetch: Parameters<typeof bindPiStream>[1]['fetch'],
    providerId?: string,
    readResponsesPdf?: Parameters<typeof bindPiStream>[1]['readResponsesPdf'],
  ) {
    return bindPiStream(
      {
        ...resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES),
        loadStreamSimple: async () => streamResponses as PiStreamFn,
      },
      {
        apiKey: 'fixture',
        fetch,
        headers: {},
        maxRetries: 0,
        maxTokens: 256,
        providerId,
        readResponsesPdf,
        shouldStream: true,
      },
    );
  }

  const model: Model<Api> = { ...wire, api: 'openai-responses', reasoning: true };

  const pdfFailures = [
    { errorCode: 'attachment_model_unsupported', pdfData: 'JVBERg==' },
    { errorCode: 'attachment_unavailable', pdfData: undefined },
  ];

  test.each(pdfFailures)('recovers after PDF $errorCode', async ({ errorCode, pdfData }) => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const queuedSettled = Promise.withResolvers<void>();
    const sent: string[] = [];
    const readPdf = jest.fn(async () => {
      started.resolve();
      await release.promise;
      return pdfData;
    });
    const stream = await responses(
      async (_url, init) => {
        const body = String(init?.body);
        sent.push(body);
        if (body.includes('"type":"input_file"')) {
          return rejected(400, 'invalid_value', "Invalid value: 'input_file'.");
        }
        const events = [
          {
            type: 'response.output_item.done',
            output_index: 0,
            item: {
              id: 'msg-1',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Answered', annotations: [] }],
            },
          },
          { type: 'response.completed', response: { id: 'resp-1', status: 'completed' } },
        ];
        return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
          headers: { 'Content-Type': 'text/event-stream' },
        });
      },
      undefined,
      readPdf,
    );
    const runtime = await startRuntime(model, stream);
    const observation = await runtime.observe(lane, (event) => {
      if (
        event.type === 'turn.updated' &&
        event.turn.identity.requestId === 'queued' &&
        (event.turn.status === 'completed' || event.turn.status === 'failed')
      )
        queuedSettled.resolve();
    });
    try {
      const first = submitAndWait(runtime, 'Read report', lane, [
        {
          type: 'text-attachment',
          inlinePdf: true,
          fileEntryId: '00000000-0000-7000-8000-000000000001',
          revision: 42,
          mediaType: 'application/pdf',
          name: 'report.pdf',
          text: 'Managed PDF: report.pdf',
          truncated: false,
          trust: 'untrusted-user-content',
          attachmentReport: {
            mode: 'provider-document',
            sourceTruncated: false,
            requestTruncated: false,
          },
        },
      ]);
      await started.promise;
      const queued = await runtime.submit(lane, {
        requestId: 'queued',
        turnId: 'turn-queued',
        userMessageId: 'user-queued',
        assistantMessageId: 'answer-queued',
        createdAt: 2,
        input: [{ type: 'text', text: 'Queued question' }],
        metadata: {},
      });
      expect(queued.status).toBe('queued');
      release.resolve();
      expect(await first).toMatchObject({
        status: 'failed',
        error: { code: errorCode },
      });
      await queuedSettled.promise;
      expect((await runtime.message(lane, 'answer-queued'))?.turn.status).toBe('completed');
      expect((await submitAndWait(runtime, 'Later question')).status).toBe('completed');

      expect(sent).toHaveLength(pdfData ? 3 : 2);
      if (pdfData) expect(sent[0]).toContain('"type":"input_file"');
      const followUps = sent.slice(-2);
      expect(followUps[0]).toContain('Queued question');
      expect(followUps[1]).toContain('Later question');
      for (const body of followUps) {
        expect(body).toContain('Read report');
        expect(body).not.toContain('"type":"input_file"');
        expect(body).not.toContain('data:application/pdf;base64,');
      }
      expect(readPdf).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
      await observation.unsubscribe();
      await runtime.close();
    }
  });

  test('lets Hugging Face send a request whose oversized historical reasoning is removed', async () => {
    const fetch = jest.fn(
      async (_url: unknown, _init?: RequestInit) =>
        new Response(
          [
            {
              type: 'response.output_item.added',
              output_index: 0,
              item: { id: 'msg-1', type: 'message', role: 'assistant', content: [] },
            },
            {
              type: 'response.output_text.delta',
              output_index: 0,
              content_index: 0,
              delta: 'Sent',
            },
            {
              type: 'response.output_item.done',
              output_index: 0,
              item: {
                id: 'msg-1',
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Sent', annotations: [] }],
              },
            },
            { type: 'response.completed', response: { id: 'resp-1', status: 'completed' } },
          ]
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join(''),
          {
            headers: { 'Content-Type': 'text/event-stream' },
          },
        ),
    );
    const stream = await responses(fetch, 'huggingface');
    const assistant = {
      ...emptyAssistantMessage(model),
      stopReason: 'stop' as const,
      usage: { ...emptyAssistantMessage(model).usage, input: 10, totalTokens: 10 },
      content: [
        { type: 'thinking' as const, thinking: '界'.repeat(1_500_000) },
        { type: 'text' as const, text: 'Previous answer' },
      ],
    };
    expect(Buffer.byteLength(JSON.stringify(assistant), 'utf8')).toBeGreaterThan(limit);
    const runtime = await startRuntime(model, (wireModel, context, options) => {
      if (!context.messages.some((message) => message.role === 'assistant')) {
        const source = new AssistantMessageEventStream();
        source.push({ type: 'done', reason: 'stop', message: assistant });
        source.end();
        return source;
      }
      return stream(wireModel, context, options);
    });
    try {
      expect((await submitAndWait(runtime, 'First question')).status).toBe('completed');
      const next = await submitAndWait(runtime, 'Next question');
      expect({ status: next.status, error: next.error }).toEqual({
        status: 'completed',
        error: null,
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      const body = String(fetch.mock.calls[0]![1]?.body);
      expect(Buffer.byteLength(body, 'utf8')).toBeLessThan(limit);
      expect(body).toContain('Previous answer');
      expect(body).toContain('Next question');
      expect(body).not.toContain('界');
    } finally {
      await runtime.close();
    }
  });

  test('blocks a request when DeepSeek file expansion makes the wire JSON too large', async () => {
    const fetch = jest.fn(async () => new Response(null, { status: 200 }));
    const upload = jest.fn(async () => 'provider-file-id');
    const stream = withPiDeepseekFiles(await responses(fetch), upload);
    const file: PiProviderDocument = {
      type: 'text',
      text: '界'.repeat(1_500_000),
      cherryProviderDocument: {
        fileEntryId: '019c20b7-2a46-7410-a7ec-f3e793035607' as NonNullable<
          PiProviderDocument['cherryProviderDocument']
        >['fileEntryId'],
        mediaType: 'application/pdf',
      },
    };
    let placeholderBytes = 0;
    const source = await stream(
      model,
      normalizeContext({ messages: [{ role: 'user', content: [file], timestamp: 1 }] }),
      {
        maxPayloadBytes: limit,
        onPayload: (payload) => {
          placeholderBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
        },
      },
    );
    expect((await source.result()).errorMessage).toContain('Request payload too large');
    expect(placeholderBytes).toBeGreaterThan(0);
    expect(placeholderBytes).toBeLessThan(limit);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('applies the serialized request limit after expanding an inline PDF', async () => {
    const fetch = jest.fn(async () => new Response(null, { status: 200 }));
    const readPdf = jest.fn(async () => 'JVBE'.repeat(1_024));
    const stream = await responses(fetch, undefined, readPdf);
    const file: PiProviderDocument = {
      type: 'text',
      text: 'Managed PDF: report.pdf',
      cherryProviderDocument: {
        fileEntryId: '019c20b7-2a46-7410-a7ec-f3e793035607' as NonNullable<
          PiProviderDocument['cherryProviderDocument']
        >['fileEntryId'],
        mediaType: 'application/pdf',
        inlinePdfName: 'report.pdf',
      },
    };

    const source = await stream(
      model,
      normalizeContext({ messages: [{ role: 'user', content: [file], timestamp: 1 }] }),
      { maxPayloadBytes: 2_048 },
    );

    expect((await source.result()).errorMessage).toContain('Request payload too large');
    expect(readPdf).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});
