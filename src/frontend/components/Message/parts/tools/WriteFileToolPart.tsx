import { MessagePart } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { MessageDetailText } from '@/frontend/components/MessageDetail';

import {
  fileSaveStatusKey,
  formatFileToolSize,
  getFileToolRejection,
} from './fileToolContentPresentation';
import { GenericToolPart } from './GenericToolPart';
import { getToolName, isRecord, type ToolMessagePart } from './toolPartState';

const WRITE_FILE_TOOL_NAME = 'write_file';

type WriteFileToolPartProps = {
  part: ToolMessagePart;
};

/**
 * Active, completed, and rejected writes use a user-facing rendering.
 *
 * The written file itself is already in the transcript: the tool returns it as
 * an artifact, and the Host persists that as a `purpose: 'artifact'` file part
 * which renders its own card. The tool detail therefore summarizes the result
 * without drawing another file card or exposing its internal entry id.
 */
export function WriteFileToolPart({ part }: WriteFileToolPartProps) {
  const { t } = useTranslation();
  const createdWrite = part.state === 'output-available' ? parseCreatedWrite(part.output) : null;
  const rejection = getFileToolRejection(part);
  const isActive = part.state === 'input-streaming' || part.state === 'input-available';

  if (isActive) {
    const filename = parseWriteFilename(part.input);
    const statusText =
      part.state === 'input-streaming'
        ? t('chat.builtinTool.file.generating')
        : t('chat.builtinTool.file.writing');

    return (
      <MessagePart.Tool
        state="running"
        statusText={statusText}
        testID="write-file-tool-part"
        title={t('chat.builtinTool.file.write')}
        titleAnimation={part.state === 'input-streaming' ? 'none' : 'shimmer'}
      >
        {filename ? (
          <MessagePart.ValueSection
            title={statusText}
            value={{ [t('chat.builtinTool.file.filename')]: filename }}
          />
        ) : null}
      </MessagePart.Tool>
    );
  }

  if (createdWrite === null && rejection === null) {
    return <GenericToolPart part={part} />;
  }

  if (createdWrite !== null) {
    const statusText = t(createdWrite.statusKey);
    const details = {
      [t('chat.builtinTool.file.filename')]: createdWrite.filename,
      ...(createdWrite.size === undefined
        ? {}
        : { [t('chat.builtinTool.file.size')]: formatFileToolSize(createdWrite.size) }),
    };

    return (
      <MessagePart.Tool
        state="complete"
        statusText={statusText}
        testID="write-file-tool-part"
        title={t('chat.builtinTool.file.write')}
      >
        <MessagePart.ValueSection title={statusText} value={details} />
      </MessagePart.Tool>
    );
  }

  if (rejection === null) {
    return <GenericToolPart part={part} />;
  }

  return (
    <MessagePart.Tool
      state="complete"
      statusText={t('chat.tool.callError')}
      statusTone="danger"
      testID="write-file-tool-part"
      title={t('chat.builtinTool.file.write')}
    >
      <MessageDetailText tone="danger" title={t('chat.tool.error')} value={rejection} />
    </MessagePart.Tool>
  );
}

export function isWriteFileToolPart(part: ToolMessagePart) {
  return getToolName(part) === WRITE_FILE_TOOL_NAME;
}

type CreatedWrite = {
  filename: string;
  statusKey: ReturnType<typeof fileSaveStatusKey>;
  size?: number;
};

function parseWriteFilename(input: unknown): string | null {
  if (!isRecord(input) || typeof input.filename !== 'string') return null;
  return input.filename.trim() || null;
}

/** Persisted tool output is untrusted JSON; anything else renders generically. */
function parseCreatedWrite(output: unknown): CreatedWrite | null {
  if (!isRecord(output) || output.status !== 'created' || typeof output.filename !== 'string') {
    return null;
  }

  const filename = output.filename.trim();
  if (!filename) return null;

  const size =
    typeof output.size === 'number' && Number.isFinite(output.size) && output.size >= 0
      ? output.size
      : undefined;
  return { filename, size, statusKey: fileSaveStatusKey(output.status, output.effect) };
}
