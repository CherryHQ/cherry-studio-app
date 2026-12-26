import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import {
  Button,
  MessagePart,
  Section,
  Typography,
  Glyph,
  ValueRow,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useCopyDetailText } from '@/frontend/components/MessageDetail';
import { useI18n } from '@/frontend/i18n';
import type { DiagnosticFeedbackContext } from '@/shared/contracts/diagnostics';
import type { DiagnosticEvidence, DiagnosticReport } from '@/shared/contracts/diagnosticSession';

import { configurationIssueKeys, factKeys, issueKeys, statusKeys } from '../diagnosticLabels';

export function DiagnosticEvidenceDetail({
  evidence,
  executionSource,
  target,
}: {
  evidence: DiagnosticEvidence;
  executionSource?: DiagnosticFeedbackContext['executionSource'];
  target: DiagnosticReport['target'];
}) {
  const { t, format } = useI18n();
  const copy = useCopyDetailText();
  const [isExpanded, setIsExpanded] = useState(false);
  const title = t(`diagnosis.tool.${evidence.tool}`);
  const numbers = format.numberFormatter();
  const facts: { label: string; value: string }[] = [];
  let summary = t('diagnosis.evidenceUnavailable');
  let isEndpointReachable = false;
  if (!('unavailable' in evidence)) {
    switch (evidence.tool) {
      case 'configuration': {
        const data = evidence.data;
        if (target) {
          facts.push(
            { label: t('chat.errorPart.detail.provider'), value: target.providerName },
            { label: t('chat.errorPart.detail.model'), value: target.modelName },
          );
        }
        const issueKey = data.configurationIssue
          ? configurationIssueKeys[data.configurationIssue]
          : undefined;
        summary = issueKey
          ? t(issueKey)
          : target
            ? `${target.providerName} \u00B7 ${target.modelName}`
            : t('diagnosis.issue.missing_model');
        facts.push({
          label: t('diagnosis.check.model'),
          value: issueKey
            ? t(issueKey)
            : t(
                !target
                  ? 'diagnosis.issue.missing_model'
                  : data.configurationIssue === null
                    ? 'diagnosis.configurationReady'
                    : 'diagnosis.issue.configuration',
              ),
        });
        facts.push({
          label: t('diagnosis.executionLocation'),
          value: t(
            executionSource === 'team'
              ? 'teamAgent.cloudExecution'
              : data.remoteExecution
                ? 'diagnosis.onDesktop'
                : 'diagnosis.onDevice',
          ),
        });
        if (target?.endpointHost)
          facts.push({ label: t('diagnosis.endpointHost'), value: target.endpointHost });
        break;
      }
      case 'endpoint': {
        const data = evidence.data;
        isEndpointReachable = data.status === 'pass';
        summary = data.issue
          ? t(issueKeys[data.issue])
          : t(isEndpointReachable ? 'diagnosis.endpointReachable' : statusKeys[data.status]);
        facts.push({
          label: t('diagnosis.check.endpoint'),
          value: t(isEndpointReachable ? 'diagnosis.endpointReachable' : statusKeys[data.status]),
        });
        if (target?.endpointHost)
          facts.push({ label: t('diagnosis.endpointHost'), value: target.endpointHost });
        for (const key of ['httpStatus', 'latencyMs'] as const) {
          const value = data.facts?.[key];
          if (value !== undefined)
            facts.push({ label: t(factKeys[key]), value: numbers.format(value) });
        }
        break;
      }
      case 'plugins': {
        const data = evidence.data;
        facts.push(
          {
            label: t('diagnosis.fact.enabledCount'),
            value: numbers.format(data.enabledCount),
          },
          {
            label: t('diagnosis.fact.connectedCount'),
            value: numbers.format(data.connectedCount),
          },
        );
        summary = facts.map((fact) => `${fact.label} ${fact.value}`).join(' \u00B7 ');
        break;
      }
      case 'logs': {
        summary = `${t('diagnosis.fact.recordCount')} ${numbers.format(evidence.data.length)}`;
        facts.push({
          label: t('diagnosis.fact.recordCount'),
          value: numbers.format(evidence.data.length),
        });
        break;
      }
      default: {
        const unexpected: never = evidence;
        throw new Error(`Unsupported diagnostic evidence: ${unexpected}`);
      }
    }
  }

  function copyRawData() {
    void copy(() =>
      JSON.stringify(
        'unavailable' in evidence
          ? { status: 'unavailable', reason: evidence.unavailable }
          : evidence.data,
        null,
        2,
      ),
    );
  }

  return (
    <ContentStack gap="compact">
      <Section.Item
        accessibilityLabel={`${title}, ${summary}`}
        accessibilityState={{ expanded: isExpanded }}
        density="compact"
        description={<Typography.Caption>{summary}</Typography.Caption>}
        inset="none"
        label={<Typography.Compact>{title}</Typography.Compact>}
        onPress={() => setIsExpanded(!isExpanded)}
        testID={`diagnosis-evidence-${evidence.id}`}
        trailing={
          isExpanded ? (
            <Glyph icon={ChevronDownIcon} tone="muted" />
          ) : (
            <Glyph icon={ChevronRightIcon} tone="muted" />
          )
        }
      />
      {isExpanded ? (
        <Section.Facts>
          {facts.map((fact) => (
            <ValueRow
              key={fact.label}
              label={fact.label}
              value={fact.value}
              variant="detail"
              selectable
            />
          ))}
          {isEndpointReachable ? (
            <Typography.Caption>{t('diagnosis.endpointNote')}</Typography.Caption>
          ) : null}
          {evidence.tool === 'logs' && !('unavailable' in evidence) && evidence.data.length > 0 ? (
            <MessagePart.TextBody value={JSON.stringify(evidence.data, null, 2)} />
          ) : null}
          <ContentStack align="end">
            <Button
              onPress={copyRawData}
              size="inline"
              testID={`diagnosis-evidence-${evidence.id}-copy`}
              variant="link"
            >
              {t('diagnosis.copyRawData')}
            </Button>
          </ContentStack>
        </Section.Facts>
      ) : null}
    </ContentStack>
  );
}
