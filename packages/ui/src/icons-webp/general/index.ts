/**
 * Auto-generated general icon registry
 * Do not edit manually.
 *
 * Total icons: 24
 */

import type { IconSource } from '../types';

const ICON_LOADERS = {
  'add-category': (): IconSource => ({
    light: require('./light/add-category.webp'),
    dark: require('./light/add-category.webp'),
  }),
  'ai-chat': (): IconSource => ({
    light: require('./light/ai-chat.webp'),
    dark: require('./light/ai-chat.webp'),
  }),
  'ai-essentials-icon-set': (): IconSource => ({
    light: require('./light/ai-essentials-icon-set.webp'),
    dark: require('./light/ai-essentials-icon-set.webp'),
  }),
  'ai-prompt': (): IconSource => ({
    light: require('./light/ai-prompt.webp'),
    dark: require('./light/ai-prompt.webp'),
  }),
  'aicon-27': (): IconSource => ({
    light: require('./light/aicon-27.webp'),
    dark: require('./light/aicon-27.webp'),
  }),
  'antigravity-cli': (): IconSource => ({
    light: require('./light/antigravity-cli.webp'),
    dark: require('./light/antigravity-cli.webp'),
  }),
  'brain-circuit': (): IconSource => ({
    light: require('./light/brain-circuit.webp'),
    dark: require('./light/brain-circuit.webp'),
  }),
  'brain-cog': (): IconSource => ({
    light: require('./light/brain-cog.webp'),
    dark: require('./light/brain-cog.webp'),
  }),
  brain: (): IconSource => ({
    light: require('./light/brain.webp'),
    dark: require('./light/brain.webp'),
  }),
  'claude-code': (): IconSource => ({
    light: require('./light/claude-code.webp'),
    dark: require('./light/claude-code.webp'),
  }),
  'code-ai': (): IconSource => ({
    light: require('./light/code-ai.webp'),
    dark: require('./light/code-ai.webp'),
  }),
  emoji: (): IconSource => ({
    light: require('./light/emoji.webp'),
    dark: require('./light/emoji.webp'),
  }),
  'gemini-cli': (): IconSource => ({
    light: require('./light/gemini-cli.webp'),
    dark: require('./light/gemini-cli.webp'),
  }),
  'github-copilot-cli': (): IconSource => ({
    light: require('./light/github-copilot-cli.webp'),
    dark: require('./light/github-copilot-cli.webp'),
  }),
  group: (): IconSource => ({
    light: require('./light/group.webp'),
    dark: require('./light/group.webp'),
  }),
  'kimi-cli': (): IconSource => ({
    light: require('./light/kimi-cli.webp'),
    dark: require('./light/kimi-cli.webp'),
  }),
  'message-ai-1': (): IconSource => ({
    light: require('./light/message-ai-1.webp'),
    dark: require('./light/message-ai-1.webp'),
  }),
  'message-balloon-ai-1': (): IconSource => ({
    light: require('./light/message-balloon-ai-1.webp'),
    dark: require('./light/message-balloon-ai-1.webp'),
  }),
  'open-code': (): IconSource => ({
    light: require('./light/open-code.webp'),
    dark: require('./dark/open-code.webp'),
  }),
  'openai-codex': (): IconSource => ({
    light: require('./light/openai-codex.webp'),
    dark: require('./light/openai-codex.webp'),
  }),
  'pi-cli': (): IconSource => ({
    light: require('./light/pi-cli.webp'),
    dark: require('./dark/pi-cli.webp'),
  }),
  'qoder-cli': (): IconSource => ({
    light: require('./light/qoder-cli.webp'),
    dark: require('./dark/qoder-cli.webp'),
  }),
  'qwen-code': (): IconSource => ({
    light: require('./light/qwen-code.webp'),
    dark: require('./light/qwen-code.webp'),
  }),
  vector: (): IconSource => ({
    light: require('./light/vector.webp'),
    dark: require('./light/vector.webp'),
  }),
} as const satisfies Record<string, () => IconSource>;

export type GeneralIconKey = keyof typeof ICON_LOADERS;

const iconCache = new Map<GeneralIconKey, IconSource>();

function getCachedIcon(key: GeneralIconKey): IconSource {
  let source = iconCache.get(key);
  if (!source) {
    source = ICON_LOADERS[key]();
    iconCache.set(key, source);
  }
  return source;
}

function loadIcon(key: string): IconSource | undefined {
  return Object.prototype.hasOwnProperty.call(ICON_LOADERS, key)
    ? getCachedIcon(key as GeneralIconKey)
    : undefined;
}

export const GENERAL_ICONS = {} as { readonly [K in GeneralIconKey]: IconSource };

for (const key of Object.keys(ICON_LOADERS) as GeneralIconKey[]) {
  Object.defineProperty(GENERAL_ICONS, key, {
    enumerable: true,
    get: () => getCachedIcon(key),
  });
}

function toCamelCase(iconId: string) {
  const parts = iconId.split('-');

  return (
    parts[0] +
    parts
      .slice(1)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('')
  );
}

function toKebabCase(iconId: string) {
  return iconId
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

export function resolveGeneralIcon(iconId: string): IconSource | undefined {
  if (!iconId) return undefined;

  return loadIcon(iconId) ?? loadIcon(toKebabCase(iconId)) ?? loadIcon(toCamelCase(iconId));
}
