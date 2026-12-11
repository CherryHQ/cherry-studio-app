import { MessagePart } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { sshErrorLabel } from '@/frontend/hooks/ssh';
import { SshError, SshErrorCodeSchema } from '@/shared/data/types/ssh';
import { formatCommandPreview, readCommandInput } from '@/shared/utils/commandTool';

import { CommandToolContent } from './CommandToolContent';
import { DeferredToolOutputBoundary } from './DeferredToolOutputBoundary';
import { GenericToolPart } from './GenericToolPart';
import { isRecord, type ToolPartDetailProps } from './toolPartState';

/** Uses the shared summary row and detail sheet, while preserving literal shell input/output. */
export function SshToolPart(detailProps: ToolPartDetailProps) {
  const { part } = detailProps;
  const { t } = useTranslation();
  if (part.state !== 'output-available' || !isRecord(part.output))
    return <GenericToolPart {...detailProps} />;
  const output = part.output;
  const command = readCommandInput(part.input);
  const commandPreview = command ? formatCommandPreview(command) : undefined;
  const failed =
    output.state === 'not-started' ||
    Boolean(output.error) ||
    (typeof output.exitCode === 'number' && output.exitCode !== 0);
  const unknown = output.state === 'unknown';
  return (
    <MessagePart.Tool
      detailTitle={t('ssh.command.run')}
      title={commandPreview ?? t('ssh.command.run')}
      state="complete"
      statusText={
        unknown
          ? t('ssh.command.outcomeUnknown')
          : typeof output.exitCode === 'number'
            ? t('ssh.command.exit', { code: output.exitCode })
            : failed
              ? t('chat.tool.callError')
              : undefined
      }
      statusTone={unknown ? 'warning' : failed ? 'danger' : 'default'}
      testID="ssh-tool-part"
    >
      <DeferredToolOutputBoundary {...detailProps}>
        {(resolvedPart) => (
          <CommandToolContent
            command={command}
            input={resolvedPart.input}
            outputText={formatSshOutput(resolvedPart.output, t)}
          />
        )}
      </DeferredToolOutputBoundary>
    </MessagePart.Tool>
  );
}

function formatSshOutput(output: unknown, t: ReturnType<typeof useTranslation>['t']) {
  if (!isRecord(output)) return '';
  const error = SshErrorCodeSchema.safeParse(output.error);
  return [
    error.success ? sshErrorLabel(new SshError(error.data), t) : '',
    typeof output.stdout === 'string' ? output.stdout : '',
    typeof output.stderr === 'string' && output.stderr ? `stderr:\n${output.stderr}` : '',
    output.truncated ? t('ssh.command.truncated') : '',
  ]
    .filter(Boolean)
    .join('\n');
}
