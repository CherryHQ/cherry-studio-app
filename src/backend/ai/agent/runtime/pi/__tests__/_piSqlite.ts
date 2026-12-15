import { DatabaseSync } from 'node:sqlite';

import type { Context } from '@earendil-works/chord/context';
import type { Api, Model } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import {
  CompactionTask,
  createRegistry,
  hook,
  LiveDoc,
  type Storage,
  type SubmissionId,
  type TaskId,
  UserEntry,
} from '@earendil-works/pi-durable';

import type { RuntimeSqlDatabase, RuntimeSqlExecutor, RuntimeSqlValue } from '../../durableTypes';
import { PiDurableRuntime } from '../PiDurableRuntime';
import { emptyAssistantMessage } from '../piStreamEvents';

export function openSqlite(path: string): RuntimeSqlDatabase {
  const raw = new DatabaseSync(path);
  const executor: RuntimeSqlExecutor = {
    async exec(sql) {
      raw.exec(sql);
    },
    async run(sql, ...params) {
      raw.prepare(sql).run(...params);
    },
    async runCounted(sql, ...params) {
      return Number(raw.prepare(sql).run(...params).changes);
    },
    async get<Row extends object>(sql: string, ...params: RuntimeSqlValue[]) {
      return raw.prepare(sql).get(...params) as Row | undefined;
    },
    async all<Row extends object>(sql: string, ...params: RuntimeSqlValue[]) {
      return raw.prepare(sql).all(...params) as Row[];
    },
  };
  return {
    ...executor,
    async transaction(callback) {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const result = await callback(executor);
        raw.exec('COMMIT');
        return result;
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
    async close() {
      raw.close();
    },
  };
}

/** Hold one generation and its summary independently, so either can reach Pi's boundary first. */
export async function openCompactionFixture(storage: Storage) {
  const model: Model<Api> = {
    api: 'openai-responses',
    provider: 'test',
    id: 'small-context',
    name: 'Small context',
    baseUrl: '',
    contextWindow: 120,
    maxTokens: 32,
    input: ['text'],
    reasoning: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const models = createModels({
    authContext: { env: async () => undefined, fileExists: async () => false },
  });
  const stream = new AssistantMessageEventStream();
  const generating = Promise.withResolvers<void>();
  jest.spyOn(models, 'getModel').mockReturnValue(model);
  jest.spyOn(models, 'streamSimple').mockImplementation((_model, _messages, options) => {
    options?.signal?.addEventListener(
      'abort',
      () => {
        stream.push({
          type: 'error',
          reason: 'aborted',
          error: { ...emptyAssistantMessage(model), stopReason: 'aborted' },
        });
      },
      { once: true },
    );
    generating.resolve();
    return stream;
  });
  const compactStarted = Promise.withResolvers<AbortSignal>();
  const summary = Promise.withResolvers<void>();
  const beforeCompact = jest.fn(async (_compaction: unknown, _api: unknown, context: Context) => {
    compactStarted.resolve(context.abortSignal!);
    await summary.promise;
    return { kind: 'summary' as const, summary: 'Background compacted summary' };
  });
  const registry = createRegistry();
  registry.install({
    name: 'test.background-compaction',
    hooks: [hook(CompactionTask, { beforeCompact })],
  });
  const runtime = await PiDurableRuntime.open(storage, {
    models,
    registry,
    settings: {
      afterFailedRun: 'continue',
      compaction: { enabled: true, reserveTokens: 20, keepRecentTokens: 1, backgroundTokens: 60 },
    },
  });

  const prepare = (sessionId: string, ownerTaskId?: TaskId) =>
    runtime.ensureConversation({
      sessionId,
      ownerTaskId,
      revision: 0,
      agent: { model: { provider: model.provider, modelId: model.id } },
      entries: [
        {
          kind: UserEntry.kind,
          model: [{ role: 'user', content: 'Old context '.repeat(14), timestamp: 1 }],
        },
        {
          kind: UserEntry.kind,
          model: [{ role: 'user', content: 'Recent context', timestamp: 2 }],
        },
      ],
    });

  async function startTurn(sessionId: string, ownerTaskId?: TaskId) {
    const conversation = await prepare(sessionId, ownerTaskId);
    const turn = await runtime.submit(
      sessionId,
      { type: 'input', requestId: 'turn-1', content: 'Short question' },
      { userMessageId: 'user-1', assistantMessageId: 'assistant-1' },
    );
    await Promise.all([generating.promise, compactStarted.promise]);
    return { conversation, turn };
  }

  async function queueSummary(sessionId: string, ownerTaskId?: TaskId) {
    const { conversation } = await startTurn(sessionId, ownerTaskId);
    const live = await runtime.snapshotDocument(LiveDoc, conversation.id);
    const taskId = live!.compactions![0]!.taskId;
    const queued = Promise.withResolvers<SubmissionId>();
    const detach = await runtime.observeSubmissions(sessionId, (records) => {
      for (const record of records)
        if (record.type === 'write' && record.status === 'queued') queued.resolve(record.id);
    });
    try {
      summary.resolve();
      return { conversation, taskId, writeId: await queued.promise };
    } finally {
      detach();
    }
  }

  function finishTurn() {
    const message = {
      ...emptyAssistantMessage(model),
      stopReason: 'stop' as const,
      content: [{ type: 'text' as const, text: 'Answer' }],
    };
    stream.push({ type: 'done', reason: 'stop', message });
    stream.end(message);
  }

  return {
    runtime,
    prepare,
    startTurn,
    queueSummary,
    finishTurn,
    compactStarted: compactStarted.promise,
    finishSummary: summary.resolve,
    beforeCompact,
  };
}
