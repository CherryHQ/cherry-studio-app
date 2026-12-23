import ToolCaseIcon from '@cherrystudio/app-icons/icons/tool-case';
import { MessagePart, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { TextChangePreview } from '@/frontend/components/TextChangePreview';
import { SkillActivationSchema } from '@/shared/data/types/skill';

import { DeferredToolOutputBoundary } from './DeferredToolOutputBoundary';
import { GenericToolPart } from './GenericToolPart';
import { getBuiltInToolLookupName, isRecord, type ToolPartDetailProps } from './toolPartState';

/** A load receipt is activity; its instruction body is not a completed user task. */
export function SkillToolPart(detailProps: ToolPartDetailProps) {
  const { part } = detailProps;
  const { t } = useTranslation();
  const output = part.state === 'output-available' && isRecord(part.output) ? part.output : null;
  const toolName = getBuiltInToolLookupName(part);
  if (toolName === 'adapt_skill') return <SkillAdaptationPart {...detailProps} output={output} />;
  if (toolName !== 'load_skill') return <SkillManagementPart {...detailProps} output={output} />;
  const activation = SkillActivationSchema.safeParse(
    output?.status === 'ok' ? output.activation : null,
  );
  if (!activation.success) return <GenericToolPart {...detailProps} />;
  return (
    <MessagePart.Tool
      icon={ToolCaseIcon}
      title={t('skills.activity.load')}
      state="complete"
      statusText={activation.data.name}
      testID="skill-load-receipt"
    >
      <ContentStack gap="compact">
        <Typography.Compact selectable>{activation.data.name}</Typography.Compact>
        {typeof output?.description === 'string' ? (
          <Typography.Description selectable>{output.description}</Typography.Description>
        ) : null}
      </ContentStack>
    </MessagePart.Tool>
  );
}

function SkillAdaptationPart({
  output,
  ...detailProps
}: ToolPartDetailProps & {
  output: Record<string, unknown> | null;
}) {
  const { t } = useTranslation();
  if (output?.status === 'error')
    return (
      <ContentStack gap="compact" size="fullWidth">
        <Typography.Compact accessibilityRole="alert" tone="error">
          {t('skills.adaptation.failed')}
        </Typography.Compact>
        <GenericToolPart {...detailProps} />
      </ContentStack>
    );
  if (!output || !['adapted', 'unchanged'].includes(String(output.status)))
    return <GenericToolPart {...detailProps} />;
  const saved = output.status === 'adapted';
  const changes = Array.isArray(output.changes)
    ? output.changes.filter(
        (change): change is { before: string; after: string; reason: string } =>
          isRecord(change) &&
          typeof change.before === 'string' &&
          typeof change.after === 'string' &&
          typeof change.reason === 'string',
      )
    : [];
  return (
    <ContentStack gap="item" size="fullWidth" testID="skill-adaptation-receipt">
      <ContentStack gap="tight">
        <Typography.Body emphasis="medium" selectable>
          {typeof output.name === 'string' ? output.name : t('skills.adaptation.title')}
        </Typography.Body>
        <Typography.Description>
          {t(saved ? 'skills.adaptation.saved' : 'skills.adaptation.unchanged')}
        </Typography.Description>
      </ContentStack>
      {saved && output.instructionsLoaded !== true ? (
        <Typography.Compact accessibilityRole="alert" tone="warning">
          {t('skills.adaptation.reloadFailed')}
        </Typography.Compact>
      ) : null}
      {saved ? (
        <ContentStack gap="compact">
          {changes.map((change) => (
            <Typography.Compact key={change.before} selectable>
              {change.reason}
            </Typography.Compact>
          ))}
        </ContentStack>
      ) : null}
      <MessagePart.Tool
        detailTitle={typeof output.name === 'string' ? output.name : t('skills.adaptation.title')}
        state="complete"
        title={t(saved ? 'skills.adaptation.viewChanges' : 'skills.adaptation.viewProposal')}
        testID="skill-adaptation-changes"
      >
        <ContentStack gap="group">
          {changes.map((change) => (
            <TextChangePreview key={change.before} change={change} t={t} />
          ))}
        </ContentStack>
      </MessagePart.Tool>
    </ContentStack>
  );
}

function SkillManagementPart({
  output,
  ...detailProps
}: ToolPartDetailProps & {
  output: Record<string, unknown> | null;
}) {
  const { t } = useTranslation();
  if (output?.status === 'installed') {
    return (
      <MessagePart.Tool
        title={t('skills.candidate.install')}
        state="complete"
        statusText={t('skills.find.installed')}
      >
        <DeferredToolOutputBoundary {...detailProps}>
          {(resolvedPart) => {
            const result = isRecord(resolvedPart.output) ? resolvedPart.output : undefined;
            return (
              <ContentStack gap="compact">
                <Typography.Compact selectable>
                  {typeof result?.name === 'string' ? result.name : ''}
                </Typography.Compact>
                {typeof result?.source === 'string' ? (
                  <Typography.Caption selectable>{result.source}</Typography.Caption>
                ) : null}
              </ContentStack>
            );
          }}
        </DeferredToolOutputBoundary>
      </MessagePart.Tool>
    );
  }
  return <GenericToolPart {...detailProps} />;
}
