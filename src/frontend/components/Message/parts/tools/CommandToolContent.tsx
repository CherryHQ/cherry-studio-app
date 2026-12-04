import { useTranslation } from 'react-i18next';

import { MessageDetailText, MessageDetailValue } from '@/frontend/components/MessageDetail';

import { GenericToolContent } from './GenericToolPart';

type CommandToolContentProps = {
  command?: string;
  input?: unknown;
  outputText?: string;
  fallbackOutput?: unknown;
  statusText?: string;
  failed?: boolean;
  language?: string;
};

/** Shared command output, status/error, and shell command detail presentation. */
export function CommandToolContent({
  command,
  input,
  outputText,
  fallbackOutput,
  statusText,
  failed,
  language = 'bash',
}: CommandToolContentProps) {
  const { t } = useTranslation();

  return (
    <>
      <MessageDetailText
        title={t(failed ? 'chat.tool.error' : 'chat.tool.result')}
        tone={failed ? 'danger' : undefined}
        value={statusText}
      />
      {outputText !== undefined ? (
        <MessageDetailText
          title={t('chat.tool.output')}
          value={outputText || t('ssh.command.emptyOutput')}
          variant="code"
        />
      ) : fallbackOutput !== undefined ? (
        <GenericToolContent output={fallbackOutput} />
      ) : null}
      {command !== undefined ? (
        <MessageDetailText
          language={language}
          title={t('ssh.command.label')}
          value={command}
          variant="code"
        />
      ) : (
        <MessageDetailValue title={t('chat.tool.arguments')} value={input} />
      )}
    </>
  );
}
