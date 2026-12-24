import type { RecordAiInvocationInput } from '@/backend/data/services/AiUsageRecordService';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { AiUsageSourceSnapshot } from '@/shared/data/types/aiUsageRecord';

import type { RuntimeTextGenerator, RuntimeUsageReport } from './agent/runtime';

type GenerateText = RuntimeTextGenerator['generateText'];
type WorkflowOptions = Omit<NonNullable<Parameters<GenerateText>[1]>, 'onUsage'> & {
  source?: AiUsageSourceSnapshot;
};

/** One-shot workflows own the prompt and result. Only the runtime knows which
 * model actually ran, including any fallback invocations. */
export function createWorkflowLanguage(dependencies: {
  runtime(): RuntimeTextGenerator;
  recordInvocation(input: RecordAiInvocationInput): Promise<void>;
}) {
  async function record(
    owner: string,
    report: RuntimeUsageReport,
    source: AiUsageSourceSnapshot | null = null,
  ) {
    try {
      await dependencies.recordInvocation({
        ...report,
        context: { ...report.context, messageRef: null, source },
        modality: 'language',
      });
    } catch {
      loggerService.withContext(owner).warn('Failed to record language model usage');
    }
  }

  return {
    textGenerator(owner: string) {
      return {
        generateText(
          request: Parameters<GenerateText>[0],
          { source, ...options }: WorkflowOptions = {},
        ) {
          return dependencies.runtime().generateText(request, {
            ...options,
            onUsage: (report) => record(owner, report, source),
          });
        },
      };
    },
    recordDiagnostic(report: RuntimeUsageReport) {
      return record('Diagnostics', report);
    },
    recordModelCheck({ completedAt, context, usage }: RuntimeUsageReport, requestId: string) {
      return record('ModelsModule', { completedAt, context, requestId, usage });
    },
  };
}
