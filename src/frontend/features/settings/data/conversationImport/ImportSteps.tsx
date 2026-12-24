import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import { ActivityDot, Badge, Glyph, Spinner, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import type { ConversationImportProgress } from '@/shared/contracts/conversationImport';

type Phase = 'link' | ConversationImportProgress['phase'];
const linkSteps: Phase[] = ['link', 'downloading', 'reading', 'importing'];
const fileSteps: Phase[] = ['reading', 'checking', 'importing'];

const STEP_LABEL_KEYS = {
  link: 'settings.data.deepseek.step.link',
  downloading: 'settings.data.deepseek.step.download',
  reading: 'settings.data.conversationImport.step.read',
  checking: 'settings.data.conversationImport.check',
  importing: 'settings.data.conversationImport.step.import',
} as const satisfies Record<Phase, string>;

export function ImportSteps({
  fromFiles,
  progress,
  failed,
  completed,
}: {
  fromFiles: boolean;
  progress?: ConversationImportProgress;
  failed: boolean;
  completed?: number;
}) {
  const { t, i18n } = useTranslation();
  const phases = fromFiles ? fileSteps : linkSteps;
  const active =
    progress?.phase === 'checking' && !fromFiles ? 'reading' : (progress?.phase ?? phases[0]);
  const steps = phases.map((id, index) => {
    const status =
      completed !== undefined || index < phases.indexOf(active)
        ? 'done'
        : id === active
          ? failed
            ? 'error'
            : 'active'
          : 'pending';
    let detail: string | undefined;
    if (completed !== undefined && id === 'importing')
      detail = completed.toLocaleString(i18n.language);
    else if (completed === undefined && progress?.phase === id && progress.total) {
      detail =
        id === 'importing' || id === 'checking'
          ? `${progress.completed.toLocaleString(i18n.language)} / ${progress.total.toLocaleString(i18n.language)}`
          : `${Math.floor((100 * progress.completed) / progress.total).toLocaleString(i18n.language)}%`;
    }
    return { id, status, label: t(STEP_LABEL_KEYS[id]), detail };
  });
  return (
    <ContentStack gap="item">
      {steps.map((step) => (
        <Inline key={step.id} gap="item">
          <Badge.Slot>
            {step.status === 'done' ? (
              <Glyph icon={CircleCheckIcon} size="inline" tone="success" />
            ) : step.status === 'active' ? (
              <Spinner size="sm" />
            ) : step.status === 'error' ? (
              <Glyph icon={CircleAlertIcon} size="inline" tone="error" />
            ) : (
              <ActivityDot tone="muted" />
            )}
          </Badge.Slot>
          <Typography.Compact
            emphasis={step.status === 'active' || step.status === 'error' ? 'medium' : undefined}
            fit="remaining"
            tone={
              step.status === 'pending' ? 'muted' : step.status === 'error' ? 'error' : 'default'
            }
          >
            {step.label}
          </Typography.Compact>
          {step.detail ? (
            <Typography.Caption
              fit="shrink"
              format="numeric"
              tone={step.status === 'error' ? 'error' : 'muted'}
            >
              {step.detail}
            </Typography.Caption>
          ) : null}
        </Inline>
      ))}
    </ContentStack>
  );
}
