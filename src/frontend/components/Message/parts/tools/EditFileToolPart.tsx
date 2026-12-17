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

const EDIT_FILE_TOOL_NAME = 'edit_file';

type EditFileToolPartProps = {
  part: ToolMessagePart;
};

export function EditFileToolPart({ part }: EditFileToolPartProps) {
  const { t } = useTranslation();
  const editedFile = part.state === 'output-available' ? parseEditedFile(part.output) : null;
  const rejection = getFileToolRejection(part);

  if (editedFile === null && rejection === null) {
    return <GenericToolPart part={part} />;
  }

  if (editedFile !== null) {
    const statusText = t(editedFile.statusKey);
    const details = {
      [t('chat.builtinTool.file.filename')]: editedFile.filename,
      [t('chat.builtinTool.file.replacements')]: String(editedFile.replacements),
      ...(editedFile.size === undefined
        ? {}
        : { [t('chat.builtinTool.file.size')]: formatFileToolSize(editedFile.size) }),
    };

    return (
      <MessagePart.Tool
        state="complete"
        statusText={statusText}
        testID="edit-file-tool-part"
        title={t('chat.builtinTool.file.edit')}
      >
        <MessagePart.ValueSection title={statusText} value={details} />
      </MessagePart.Tool>
    );
  }

  return (
    <MessagePart.Tool
      state="complete"
      statusText={t('chat.tool.callError')}
      statusTone="danger"
      testID="edit-file-tool-part"
      title={t('chat.builtinTool.file.edit')}
    >
      <MessageDetailText tone="danger" title={t('chat.tool.error')} value={rejection ?? ''} />
    </MessagePart.Tool>
  );
}

export function isEditFileToolPart(part: ToolMessagePart) {
  return getToolName(part) === EDIT_FILE_TOOL_NAME;
}

type EditedFile = {
  filename: string;
  statusKey: ReturnType<typeof fileSaveStatusKey>;
  replacements: number;
  size?: number;
};

function parseEditedFile(output: unknown): EditedFile | null {
  if (
    !isRecord(output) ||
    output.status !== 'edited' ||
    typeof output.filename !== 'string' ||
    typeof output.replacements !== 'number' ||
    !Number.isSafeInteger(output.replacements) ||
    output.replacements < 1
  ) {
    return null;
  }
  const filename = output.filename.trim();
  if (!filename) return null;

  const size =
    typeof output.size === 'number' && Number.isFinite(output.size) && output.size >= 0
      ? output.size
      : undefined;
  return {
    filename,
    replacements: output.replacements,
    size,
    statusKey: fileSaveStatusKey(output.status, output.effect),
  };
}
