import type { Translate } from '@/frontend/i18n';

import {
  getBuiltInToolLookupName,
  getToolName,
  isRecord,
  isSubagentToolPart,
  type ToolMessagePart,
} from './toolPartState';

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
export function getToolActivityTitle(part: ToolMessagePart, t: Translate): string | undefined {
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
  switch (getBuiltInToolLookupName(part)) {
    case 'browser_open':
    case 'browser_capture':
    case 'browser_use':
      return getBrowserActionTitle(part, t);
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
    case 'desktop_dispatch_task': {
      return readLabel(part.input.title);
    }
    default:
      return undefined;
  }
}

export function getBrowserActionTitle(part: ToolMessagePart, t: Translate) {
  const name = getBuiltInToolLookupName(part);
  if (name === 'browser_open') return t('browser.open');
  if (name === 'browser_capture') return t('browser.capture');
  const command = isRecord(part.input) ? part.input.command : undefined;
  switch (isRecord(command) ? command.action : undefined) {
    case 'read':
      return t('browser.action.read');
    case 'click':
      return t('browser.action.click');
    case 'fill':
      return t('browser.action.fill');
    case 'find':
      return t('browser.action.find');
    case 'wait':
      return t('browser.action.wait');
    case 'search':
      return t('browser.action.search');
    case 'back':
      return t('common.back');
    case 'scroll':
      return t('browser.action.scroll');
    case 'switch':
      return t('browser.action.switch');
    case 'handover':
      return t('browser.action.handover');
    default:
      return t('browser.use');
  }
}
