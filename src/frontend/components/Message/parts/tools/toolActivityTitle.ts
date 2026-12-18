import type { useTranslation } from 'react-i18next';

import { getToolName, isRecord, isSubagentToolPart, type ToolMessagePart } from './toolPartState';

const PROJECT_CONFIG_FILES = new Set([
  'package.json',
  'tsconfig.json',
  'pyproject.toml',
  'cargo.toml',
]);

function readLabel(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') || undefined : undefined;
}

function readFilename(value: unknown): string | undefined {
  return readLabel(value)?.split(/[/\\]/).at(-1) || undefined;
}

/** Describe known, structured inputs without exposing the path or opaque file ID. */
export function getToolActivityTitle(
  part: ToolMessagePart,
  t: ReturnType<typeof useTranslation>['t'],
): string | undefined {
  if (!isRecord(part.input)) return undefined;

  if (isSubagentToolPart(part)) {
    switch (getToolName(part)) {
      case 'stop_subagent':
        return t('chat.subagent.stop');
      case 'retry_subagent':
        return t('common.retry');
      case 'message_subagent':
        return t('chat.subagent.continue');
      default:
        return readLabel(part.input.description);
    }
  }
  switch (getToolName(part)) {
    case 'read_file': {
      const target = readFilename(part.input.path);
      if (!target) return undefined;
      return PROJECT_CONFIG_FILES.has(target.toLowerCase())
        ? t('chat.toolActivity.readProjectConfig')
        : t('chat.toolActivity.readFile', { target });
    }
    case 'write_file': {
      const target = readFilename(part.input.filename);
      return target ? t('chat.toolActivity.writeFile', { target }) : undefined;
    }
    case 'edit_file': {
      const target = readFilename(part.input.path);
      return target ? t('chat.toolActivity.editFile', { target }) : undefined;
    }
    case 'web_search': {
      const target = readLabel(part.input.query);
      return target ? t('chat.toolActivity.searchWeb', { target }) : undefined;
    }
    case 'social_search': {
      const target = readLabel(part.input.query);
      return target ? t('chat.toolActivity.searchSocial', { target }) : undefined;
    }
    default:
      return undefined;
  }
}
