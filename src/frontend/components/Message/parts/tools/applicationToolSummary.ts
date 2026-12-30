import type { LocaleFormat, TextKey, Translate } from '@/frontend/i18n';

import { isRecord, type ToolMessagePart } from './toolPartState';

const names: Readonly<Record<string, TextKey>> = {
  theme: 'settings.items.theme',
  font_size_step: 'settings.fontSize.title',
  language: 'settings.items.appLanguage',
  haptics: 'settings.haptics.title',
  keep_screen_on: 'settings.keepScreenOn.title',
  auto_collapse: 'settings.autoCollapseProcess.title',
  default_model: 'settings.model.default.title',
  translate_model: 'settings.model.translate.title',
  naming_model: 'settings.model.naming.title',
  painting_model: 'settings.model.painting.title',
};

/** A local receipt can be shown before the next model response. Never summarize personal chat text. */
export function applicationToolSummary(
  part: ToolMessagePart | undefined,
  t: Translate,
  format: LocaleFormat,
) {
  if (
    part?.state !== 'output-available' ||
    part.toolRef?.source !== 'builtin' ||
    !isRecord(part.output)
  )
    return;
  const result = part.output;
  if (part.toolRef.capabilityId === 'service_connect') {
    if (
      result.status === 'configured' &&
      result.kind === 'provider' &&
      result.models_available === true
    )
      return t('settings.provider.status.enabled');
    if (result.status === 'connected' && (result.kind === 'mcp' || result.kind === 'plugin'))
      return t('plugins.connected');
    return;
  }
  if (result.status !== 'ok') return;
  switch (part.toolRef.capabilityId) {
    case 'usage_summary': {
      if (typeof result.requests !== 'number' || !Array.isArray(result.costs)) return;
      if (result.requests === 0) return t('aiUsage.noRecords');
      const costs = result.costs.flatMap((item) =>
        isRecord(item) && typeof item.total === 'number' && typeof item.currency === 'string'
          ? [format.number(item.total, { maximumFractionDigits: 8 }) + ' ' + item.currency]
          : [],
      );
      if (typeof result.unpriced_requests === 'number' && result.unpriced_requests > 0) {
        costs.push(t('aiUsage.unpricedCalls', { value: format.number(result.unpriced_requests) }));
      }
      if (result.metric === 'tokens' && typeof result.tokens === 'number')
        costs.unshift(format.number(result.tokens) + ' ' + t('aiUsage.tokens'));
      if (result.metric === 'requests')
        costs.unshift(format.number(result.requests) + ' ' + t('aiUsage.calls'));
      return costs.join(' · ') || undefined;
    }
    case 'settings_update': {
      if (!Array.isArray(result.changed)) return;
      const changed = result.changed.flatMap((key) =>
        typeof key === 'string' && Object.hasOwn(names, key) ? [t(names[key])] : [],
      );
      return changed.length ? [t('chat.agentTool.updated'), ...changed].join(' · ') : undefined;
    }
    case 'workspace_set': {
      const name =
        result.to === null
          ? t('workspace.none')
          : isRecord(result.to) && typeof result.to.name === 'string'
            ? result.to.name
            : null;
      if (!name || !result.changed) return;
      return result.scope === 'agent_default'
        ? t('agent.form.defaultWorkspaceFolder') + ' · ' + name
        : t('workspace.openCurrent', { name });
    }
    default:
      return;
  }
}
