import type { RecordAiInvocationInput } from '@/backend/data/services/AiUsageRecordService';

import type { RuntimeTextGenerator, RuntimeUsageReport } from '../agent/runtime';
import { createWorkflowLanguage } from '../createWorkflowLanguage';

const request = {
  instructions: 'Translate',
  model: { providerId: 'provider', modelId: 'selected' },
  options: { reasoningEffort: 'none' },
  text: 'Hello',
} as const;
const report: RuntimeUsageReport = {
  requestId: 'first',
  completedAt: 1,
  usage: { totalTokens: 12 },
  metrics: { timeCompletionMs: 42 },
  context: {
    providerId: 'provider',
    providerName: null,
    modelId: 'actual',
    modelName: null,
    pricingSnapshot: null,
    trustProviderReportedCost: false,
    reportedCostCurrency: null,
    credentialReceipt: { attribution: 'unknown' },
  },
};

function setup(generateText: RuntimeTextGenerator['generateText']) {
  const recordInvocation = jest.fn(async (_input: RecordAiInvocationInput) => {});
  const runtime = jest.fn(() => ({ generateText }));
  const language = createWorkflowLanguage({ runtime, recordInvocation });
  return { language, runtime, recordInvocation };
}

it('attributes each runtime attempt to its actual model and keeps the MiniApp source out of the provider request', async () => {
  const source = { type: 'mini-app', id: 'app', name: 'Example', icon: null } as const;
  const fallback = {
    ...report,
    requestId: 'second',
    context: { ...report.context, modelId: 'fallback' },
  };
  const onChunk = jest.fn();
  const { language, runtime, recordInvocation } = setup(async (_, options) => {
    expect(options).not.toHaveProperty('source');
    await options?.onUsage?.(report);
    options?.onChunk?.({ delta: 'done' });
    await options?.onUsage?.(fallback);
    return { finishReason: 'stop', text: 'done' };
  });
  const generator = language.textGenerator('MiniAppModule');
  expect(runtime).not.toHaveBeenCalled();
  await generator.generateText(request, { source, onChunk });
  expect(onChunk).toHaveBeenCalledWith({ delta: 'done' });
  expect(recordInvocation.mock.calls).toEqual(
    [report, fallback].map((entry) => [
      {
        ...entry,
        context: { ...entry.context, source, messageRef: null },
        modality: 'language',
      },
    ]),
  );
});

it('preserves streamed text and the final result when usage persistence fails', async () => {
  const onText = jest.fn();
  const { language, recordInvocation } = setup(async (_, options) => {
    options?.onText?.('Hi');
    await options?.onUsage?.(report);
    return { finishReason: 'stop', text: 'Hi' };
  });
  recordInvocation.mockRejectedValueOnce(new Error('storage'));
  await expect(
    language.textGenerator('TranslationModule').generateText(request, { onText }),
  ).resolves.toEqual({ finishReason: 'stop', text: 'Hi' });
  expect(onText).toHaveBeenCalledWith('Hi');
  expect(recordInvocation).toHaveBeenCalledTimes(1);
});

it('propagates cancellation without synthesizing a usage report', async () => {
  const controller = new AbortController();
  const { language, recordInvocation } = setup(async (_, options) => {
    controller.abort();
    options?.signal?.throwIfAborted();
    return { finishReason: 'stop', text: '' };
  });
  await expect(
    language
      .textGenerator('AgentAutoConfigureModule')
      .generateText(request, { signal: controller.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(recordInvocation).not.toHaveBeenCalled();
});

it('uses the probe request ID and preserves diagnostic metrics without a chat association', async () => {
  const { language, recordInvocation } = setup(jest.fn());
  await language.recordModelCheck(report, 'probe');
  await language.recordDiagnostic(report);
  const context = { ...report.context, source: null, messageRef: null };
  expect(recordInvocation.mock.calls).toEqual([
    [
      {
        requestId: 'probe',
        completedAt: report.completedAt,
        usage: report.usage,
        context,
        modality: 'language',
      },
    ],
    [{ ...report, context, modality: 'language' }],
  ]);
});
