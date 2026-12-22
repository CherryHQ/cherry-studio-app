import type { ComposerSendPayload } from '@/frontend/components/Composer';
import {
  pickTextReferenceFields,
  type AgentInputPart,
  type TextReferenceFields,
} from '@/shared/contracts/agent';

export function toAgentInputParts(
  { attachments, text }: ComposerSendPayload,
  references?: TextReferenceFields,
): AgentInputPart[] {
  const parts: AgentInputPart[] = text
    ? [
        {
          type: 'text',
          text,
          ...pickTextReferenceFields(references ?? {}, { omitEmpty: true }),
        },
      ]
    : [];

  for (const attachment of attachments) {
    parts.push({
      type: 'file',
      fileEntryId: attachment.fileEntryId,
      mediaType: attachment.mediaType,
      filename: attachment.name,
    });
  }

  return parts;
}
