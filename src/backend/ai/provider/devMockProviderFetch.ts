import { DEV_MOCK_MODEL_ID } from '@/shared/utils/devMockProvider';

interface OpenAiChatMessage {
  role: string;
  content?: string | { type?: string; text?: string }[] | null;
  tool_call_id?: string;
}

interface OpenAiToolDefinition {
  type?: string;
  function?: {
    name?: string;
  };
}

interface OpenAiChatRequest {
  model?: string;
  stream?: boolean;
  messages?: OpenAiChatMessage[];
  tools?: OpenAiToolDefinition[];
}

function extractText(content: OpenAiChatMessage['content']): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function createAbortError(): Error {
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function parseRequestBody(body: BodyInit | null | undefined): OpenAiChatRequest {
  if (typeof body !== 'string' || !body.trim()) return {};
  try {
    return JSON.parse(body) as OpenAiChatRequest;
  } catch {
    return {};
  }
}

function encodeSseEvents(events: unknown[]): Uint8Array[] {
  const encoder = new TextEncoder();
  return [
    ...events.map((payload) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`)),
    encoder.encode('data: [DONE]\n\n'),
  ];
}

interface StreamBehaviorOptions {
  chunkDelayMs?: number;
  disconnectAfterChunks?: number;
}

const DEFAULT_SLOW_CHUNK_DELAY_MS = 180;
const MIN_CHUNK_DELAY_MS = 10;
const MAX_CHUNK_DELAY_MS = 2_000;
const DEFAULT_DISCONNECT_AFTER_CHUNKS = 2;

function parseStreamBehavior(userText: string): StreamBehaviorOptions {
  const delayMatch = userText.match(/\[mock:delay=(\d+)\]/u);
  const hasSlow = userText.includes('[mock:slow]');
  const hasDisconnect = userText.includes('[mock:disconnect]');

  let chunkDelayMs: number | undefined;
  if (delayMatch) {
    const parsed = Number(delayMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) {
      chunkDelayMs = Math.min(MAX_CHUNK_DELAY_MS, Math.max(MIN_CHUNK_DELAY_MS, parsed));
    }
  } else if (hasSlow) {
    chunkDelayMs = DEFAULT_SLOW_CHUNK_DELAY_MS;
  } else if (hasDisconnect) {
    chunkDelayMs = 20;
  }

  return {
    ...(chunkDelayMs !== undefined ? { chunkDelayMs } : {}),
    ...(hasDisconnect ? { disconnectAfterChunks: DEFAULT_DISCONNECT_AFTER_CHUNKS } : {}),
  };
}

function buildStreamingResponse(
  events: unknown[],
  signal?: AbortSignal | null,
  options: StreamBehaviorOptions = {},
): Response {
  const chunks = encodeSseEvents(events);
  const chunkDelayMs = options.chunkDelayMs ?? 0;
  const disconnectAfterChunks = options.disconnectAfterChunks;

  let stream: ReadableStream<Uint8Array>;
  if (chunkDelayMs <= 0 && disconnectAfterChunks === undefined) {
    stream = new ReadableStream<Uint8Array>({
      start(controller) {
        if (signal?.aborted) {
          controller.error(createAbortError());
          return;
        }
        for (const chunk of chunks) {
          if (signal?.aborted) {
            controller.error(createAbortError());
            return;
          }
          controller.enqueue(chunk);
        }
        controller.close();
      },
    });
  } else {
    let index = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let resolvePendingPull: (() => void) | null = null;
    let onAbort: (() => void) | null = null;
    let settled = false;

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (resolvePendingPull) {
        const resolve = resolvePendingPull;
        resolvePendingPull = null;
        resolve();
      }
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
        onAbort = null;
      }
    };

    // Pull-driven async emission guarantees slow consumers receive initial chunks before
    // mid-stream disconnect errors fire, while AbortSignal immediately cancels pending waits.
    stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const fail = (error: Error) => {
          if (settled) return;
          settled = true;
          cleanup();
          controller.error(error);
        };
        if (signal?.aborted) {
          fail(createAbortError());
          return;
        }
        onAbort = () => fail(createAbortError());
        signal?.addEventListener('abort', onAbort, { once: true });
      },
      pull(controller) {
        if (settled) return;
        if (signal?.aborted) {
          settled = true;
          cleanup();
          controller.error(createAbortError());
          return;
        }
        const emit = () => {
          if (settled) return;
          if (signal?.aborted) {
            settled = true;
            cleanup();
            controller.error(createAbortError());
            return;
          }
          if (disconnectAfterChunks !== undefined && index >= disconnectAfterChunks) {
            settled = true;
            cleanup();
            controller.error(new Error('Simulated dev-mock mid-stream disconnect'));
            return;
          }
          if (index >= chunks.length) {
            settled = true;
            cleanup();
            controller.close();
            return;
          }
          controller.enqueue(chunks[index]);
          index += 1;
          if (
            index >= chunks.length &&
            (disconnectAfterChunks === undefined || index < disconnectAfterChunks)
          ) {
            settled = true;
            cleanup();
            controller.close();
          }
        };

        if (index === 0 || chunkDelayMs <= 0) {
          emit();
          return;
        }
        return new Promise<void>((resolve) => {
          resolvePendingPull = resolve;
          timer = setTimeout(() => {
            timer = null;
            resolvePendingPull = null;
            emit();
            resolve();
          }, chunkDelayMs);
        });
      },
      cancel() {
        settled = true;
        cleanup();
      },
    });
  }

  const response = new Response(null, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  });
  // React Native's Response constructor only accepts finite bodies. Pi wraps this stream again.
  Object.defineProperty(response, 'body', { value: stream, configurable: true });
  return response;
}

function splitWordsIntoChunks(text: string, chunkSize = 18): string[] {
  if (text.length <= chunkSize) return [text];
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push(text.slice(i, i + chunkSize));
  }
  return chunks;
}

/**
 * Deterministic offline OpenAI-compatible fetch adapter for development E2E and Maestro flows.
 *
 * Prompt directives:
 * - `[mock:error]`      -> HTTP 500 JSON error for retry/failure UI verification
 * - `[mock:reasoning]`  -> streams `reasoning_content` before the final answer
 * - `[mock:tool]`       -> emits a tool_call for the first declared tool, then summarizes tool output
 * - `[mock:slow]`       -> streams chunks asynchronously (~180ms/chunk) for incremental UI & stop verification
 * - `[mock:delay=<ms>]` -> streams chunks with explicit per-chunk delay (clamped to 10..2000ms)
 * - `[mock:disconnect]` -> emits initial chunks asynchronously, then terminates the stream mid-flight
 * - any other prompt    -> streams `[dev-mock] Echo: <lastUserText>` immediately
 */
export function createDevMockFetch(): (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response> {
  return async (_input, init) => {
    const signal = init?.signal;
    if (signal?.aborted) {
      throw createAbortError();
    }

    const request = parseRequestBody(init?.body);
    const model = request.model ?? DEV_MOCK_MODEL_ID;
    const messages = request.messages ?? [];
    const lastMessage = messages[messages.length - 1];
    let lastUserMessage: OpenAiChatMessage | undefined;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'user') {
        lastUserMessage = messages[i];
        break;
      }
    }
    const lastUserText = extractText(lastUserMessage?.content).trim();
    const streamBehavior = parseStreamBehavior(lastUserText);
    const completionId = 'chatcmpl-dev-mock-1';
    const created = 1_760_000_000;

    if (lastUserText.includes('[mock:error]')) {
      return new Response(
        JSON.stringify({
          error: {
            message: 'Simulated dev-mock provider failure',
            type: 'server_error',
            code: 'dev_mock_error',
          },
        }),
        { status: 500, headers: { 'content-type': 'application/json' } },
      );
    }

    const wantsToolCall =
      lastUserText.includes('[mock:tool]') &&
      lastMessage?.role !== 'tool' &&
      Array.isArray(request.tools) &&
      request.tools.length > 0;

    if (wantsToolCall) {
      const toolName = request.tools?.[0]?.function?.name ?? 'mock_tool';
      const toolArgs = JSON.stringify({
        query: lastUserText.replace('[mock:tool]', '').trim() || 'demo',
      });
      const toolCallId = 'call_dev_mock_1';

      if (request.stream === false) {
        return new Response(
          JSON.stringify({
            id: completionId,
            object: 'chat.completion',
            created,
            model,
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: toolCallId,
                      type: 'function',
                      function: { name: toolName, arguments: toolArgs },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
            usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      return buildStreamingResponse(
        [
          {
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model,
            choices: [
              {
                index: 0,
                delta: {
                  role: 'assistant',
                  tool_calls: [
                    {
                      index: 0,
                      id: toolCallId,
                      type: 'function',
                      function: { name: toolName, arguments: '' },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          },
          {
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model,
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: toolArgs } }],
                },
                finish_reason: null,
              },
            ],
          },
          {
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model,
            choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
            usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
          },
        ],
        signal,
        streamBehavior,
      );
    }

    const isCompactionSummary =
      messages[0]?.role === 'system' &&
      extractText(messages[0]?.content).includes('Write a conversation summary');
    const toolResultText =
      lastMessage?.role === 'tool' ? extractText(lastMessage.content).trim() : '';
    const isSlowStream = request.stream !== false && streamBehavior.chunkDelayMs !== undefined;
    const baseReplyText = toolResultText
      ? `[dev-mock] Tool result: ${toolResultText}`
      : isCompactionSummary
        ? '<analysis>Summarizing conversation in dev-mock mode.</analysis>\n<summary>[dev-mock] Compacted summary</summary>'
        : `[dev-mock] Echo: ${lastUserText || 'ready'}`;
    const replyText =
      isSlowStream && !toolResultText && !isCompactionSummary && baseReplyText.length < 96
        ? `${baseReplyText} — chunk-1 chunk-2 chunk-3 chunk-4 chunk-5 chunk-6 chunk-7 chunk-8`
        : baseReplyText;
    const reasoningText = lastUserText.includes('[mock:reasoning]')
      ? 'Analyzing request deterministically in dev-mock mode.'
      : '';

    if (request.stream === false) {
      return new Response(
        JSON.stringify({
          id: completionId,
          object: 'chat.completion',
          created,
          model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: replyText,
                ...(reasoningText ? { reasoning_content: reasoningText } : {}),
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 14, total_tokens: 24 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    const events: unknown[] = [
      {
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }],
      },
    ];

    if (reasoningText) {
      for (const chunk of splitWordsIntoChunks(reasoningText)) {
        events.push({
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model,
          choices: [{ index: 0, delta: { reasoning_content: chunk }, finish_reason: null }],
        });
      }
    }

    for (const chunk of splitWordsIntoChunks(replyText)) {
      events.push({
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }],
      });
    }

    events.push({
      id: completionId,
      object: 'chat.completion.chunk',
      created,
      model,
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 14, total_tokens: 24 },
    });

    return buildStreamingResponse(events, signal, streamBehavior);
  };
}
