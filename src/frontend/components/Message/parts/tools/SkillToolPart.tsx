import ToolCaseIcon from '@cherrystudio/app-icons/icons/tool-case';
import { ContextMenuExclusion, MessagePart } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { TextChangePreview } from '@/frontend/components/TextChangePreview';
import { SkillActivationSchema } from '@/shared/data/types/skill';

import { DeferredToolOutputBoundary } from './DeferredToolOutputBoundary';
import { GenericToolPart } from './GenericToolPart';
import { getToolName, isRecord, type ToolPartDetailProps } from './toolPartState';

/** A load receipt is activity; its instruction body is not a completed user task. */
export function SkillToolPart(detailProps: ToolPartDetailProps) {
  const { part } = detailProps;
  const { t } = useTranslation();
  const output = part.state === 'output-available' && isRecord(part.output) ? part.output : null;
  if (getToolName(part) === 'adapt_skill')
    return <SkillAdaptationPart {...detailProps} output={output} />;
  if (getToolName(part) !== 'load_skill')
    return <SkillManagementPart {...detailProps} output={output} />;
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
      <View className="gap-2">
        <Text className="text-sm text-foreground" selectable>
          {activation.data.name}
        </Text>
        {typeof output?.description === 'string' ? (
          <Text className="text-sm text-muted-foreground" selectable>
            {output.description}
          </Text>
        ) : null}
      </View>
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
      <ContextMenuExclusion className="w-full gap-2">
        <Text accessibilityRole="alert" className="text-sm text-error">
          {t('skills.adaptation.failed')}
        </Text>
        <GenericToolPart {...detailProps} />
      </ContextMenuExclusion>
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
    <ContextMenuExclusion className="w-full gap-3" testID="skill-adaptation-receipt">
      <View className="gap-1">
        <Text className="font-medium text-base text-foreground" selectable>
          {typeof output.name === 'string' ? output.name : t('skills.adaptation.title')}
        </Text>
        <Text className="text-sm text-muted-foreground">
          {t(saved ? 'skills.adaptation.saved' : 'skills.adaptation.unchanged')}
        </Text>
      </View>
      {saved && output.instructionsLoaded !== true ? (
        <Text accessibilityRole="alert" className="text-sm text-warning">
          {t('skills.adaptation.reloadFailed')}
        </Text>
      ) : null}
      {saved ? (
        <View className="gap-2">
          {changes.map((change) => (
            <Text key={change.before} className="text-sm text-foreground" selectable>
              {change.reason}
            </Text>
          ))}
        </View>
      ) : null}
      <MessagePart.Tool
        detailTitle={typeof output.name === 'string' ? output.name : t('skills.adaptation.title')}
        state="complete"
        title={t(saved ? 'skills.adaptation.viewChanges' : 'skills.adaptation.viewProposal')}
        testID="skill-adaptation-changes"
      >
        <View className="gap-4">
          {changes.map((change) => (
            <TextChangePreview key={change.before} change={change} t={t} />
          ))}
        </View>
      </MessagePart.Tool>
    </ContextMenuExclusion>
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
              <View className="gap-2">
                <Text className="text-sm text-foreground" selectable>
                  {typeof result?.name === 'string' ? result.name : ''}
                </Text>
                {typeof result?.source === 'string' ? (
                  <Text className="text-xs text-muted-foreground" selectable>
                    {result.source}
                  </Text>
                ) : null}
              </View>
            );
          }}
        </DeferredToolOutputBoundary>
      </MessagePart.Tool>
    );
  }
  return <GenericToolPart {...detailProps} />;
}
