import { aiFailureReasonTitleKey } from '@/frontend/components/AiFailure/aiFailureDetail';
import type { TextKey } from '@/frontend/i18n';
import type { AiFailureSnapshot } from '@/shared/contracts/aiFailure';
import { classifyAiFailureReason } from '@/shared/utils/aiFailure';

export function paintingFailurePresentation(
  status: 'failed' | 'interrupted',
  failure?: AiFailureSnapshot,
  message?: string,
): { titleKey: TextKey; reasonCode: AiFailureSnapshot['reasonCode'] | undefined } {
  const reasonCode =
    failure?.reasonCode ?? (message ? classifyAiFailureReason({ message }) : undefined);
  if (status === 'interrupted') return { titleKey: 'painting.status.interrupted', reasonCode };
  if (failure?.context?.stage === 'download') {
    return {
      titleKey:
        failure.context.statusCode === 410
          ? 'painting.status.artifactExpired'
          : 'painting.status.downloadFailed',
      reasonCode,
    };
  }
  const reasonKey = reasonCode === 'unknown' ? undefined : aiFailureReasonTitleKey(reasonCode);
  return { titleKey: reasonKey ?? 'painting.status.failed', reasonCode };
}
