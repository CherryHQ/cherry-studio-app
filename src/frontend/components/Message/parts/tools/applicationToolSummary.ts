import type { LocaleFormat, Translate } from '@/frontend/i18n';
import {
  changedSettingNames,
  folderLabel,
  isApplicationTool,
  modelLabel,
  preferenceRows,
  toolRecord,
  toolText,
  type ApplicationRow,
} from '@/frontend/utils/applicationToolPresentation';
import { getBuiltInToolTitleKey } from '@/shared/data/builtInTools/titles';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { isRecord, type ToolMessagePart } from './toolPartState';

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isCurrency(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value);
}

function diagnosticRows(result: Record<string, unknown>, t: Translate): ApplicationRow[] {
  if (!Array.isArray(result.checks)) return [];
  return result.checks.flatMap((check) => {
    if (!isRecord(check)) return [];
    const { id, status } = check;
    if (id !== 'data' && id !== 'runtime' && id !== 'model' && id !== 'endpoint') return [];
    if (
      status !== 'pass' &&
      status !== 'fail' &&
      status !== 'warn' &&
      status !== 'skipped' &&
      status !== 'error' &&
      status !== 'pending'
    )
      return [];
    return [{ label: t(`diagnosis.check.${id}`), value: t(`diagnosis.status.${status}`) }];
  });
}

/** A local receipt can be shown before the next model response. Never summarize personal chat text. */
export function applicationToolSummary(
  part: ToolMessagePart | undefined,
  t: Translate,
  format: LocaleFormat,
) {
  if (
    part?.state !== 'output-available' ||
    part.toolRef?.source !== 'builtin' ||
    part.deferredToolResult ||
    !isRecord(part.output)
  )
    return;
  const name = part.toolRef.capabilityId;
  const result = part.output;
  if (result.isError || !isApplicationTool(name)) return;
  const resultCount = (items: unknown) =>
    Array.isArray(items) ? t('chat.webSearch.resultCount', { count: items.length }) : undefined;
  if (name === 'service_connect') {
    if (
      result.status === 'configured' &&
      result.kind === 'provider' &&
      result.models_available === true
    )
      return t('settings.provider.status.enabled');
    if (result.status === 'connected' && (result.kind === 'mcp' || result.kind === 'plugin'))
      return t('plugins.connected');
    if (!result.status && !result.kind) return resultCount(result.ids);
    return;
  }
  switch (name) {
    case 'diagnose_issue': {
      if (result.status === 'requires_user_action' && result.reason === 'no_visible_local_failure')
        return t('chat.application.noFailure');
      if (result.status === 'choose') return t('chat.application.chooseFailure');
      if (result.status === 'partial') return t('diagnosis.partialChecks');
      if (result.status !== 'ok' || !Array.isArray(result.checks) || !result.checks.length) return;
      if (result.configuration_issue) return t('diagnosis.issue.configuration');
      if (
        result.checks.some(
          (check) => isRecord(check) && (check.status === 'fail' || check.status === 'warn'),
        )
      )
        return t('diagnosis.needsAttention');
      if (result.checks.every((check) => isRecord(check) && check.status === 'pass'))
        return t('diagnosis.localPassed');
      return t('diagnosis.partialChecks');
    }
    case 'agent_list':
      return resultCount(result.items);
    case 'agent_get':
      return toolText(toolRecord(result.agent)?.name);
    case 'agent_set_avatar':
      return result.status === 'updated' && isRecord(result.agent)
        ? t('chat.agentTool.updated')
        : undefined;
    case 'mcp_get_server':
      return toolText(toolRecord(result.server)?.name);
    case 'mcp_create_server':
    case 'mcp_update_server':
      if ((result.status === 'created' || result.status === 'updated') && isRecord(result.server))
        return [t('backup.cloud.saved'), toolText(result.server.name)].filter(Boolean).join(' · ');
      return;
    case 'agent_set_mcp_binding':
      if (result.status === 'removed' && result.state === 'removed')
        return t('chat.agentTool.updated');
      if (
        result.status === 'updated' &&
        (result.state === 'enabled' || result.state === 'disabled')
      )
        return t(
          result.state === 'enabled'
            ? 'agent.tools.serverStatus.enabled'
            : 'settings.mcp.list.status.disabled',
        );
      return;
    case 'mcp_list_servers':
    case 'agent_list_mcp_servers':
      return resultCount(result.servers);
    case 'model_list':
      if (
        (result.status === 'choose' || result.status === 'ok') &&
        isCount(result.selectable_count)
      )
        return t('chat.application.selectable', { value: format.number(result.selectable_count) });
      return;
  }
  if (result.status !== 'ok') return;
  switch (name) {
    case 'usage_summary': {
      if (!isCount(result.requests) || !Array.isArray(result.costs)) return;
      if (result.requests === 0) return t('aiUsage.noRecords');
      const costs = result.costs.flatMap((item) =>
        isRecord(item) &&
        typeof item.total === 'number' &&
        Number.isFinite(item.total) &&
        isCurrency(item.currency)
          ? [format.number(item.total, { maximumFractionDigits: 8 }) + ' ' + item.currency]
          : [],
      );
      if (isCount(result.unpriced_requests) && result.unpriced_requests > 0) {
        costs.push(t('aiUsage.unpricedCalls', { value: format.number(result.unpriced_requests) }));
      }
      if (result.metric === 'tokens' && isCount(result.tokens))
        costs.unshift(format.number(result.tokens) + ' ' + t('aiUsage.tokens'));
      if (result.metric === 'requests')
        costs.unshift(format.number(result.requests) + ' ' + t('aiUsage.calls'));
      return costs.join(' · ') || undefined;
    }
    case 'workspace_get': {
      // The saved binding and the active turn may diverge until the next turn.
      const session = toolRecord(result.session);
      const input = toolRecord(part.input);
      if (result.session === null) return folderLabel(toolRecord(result.agent)?.default_folder, t);
      if (input?.session_id && input.session_id !== 'current')
        return folderLabel(session?.folder, t);
      return folderLabel(result.current_turn, t);
    }
    case 'settings_get':
    case 'settings_update': {
      const rows = preferenceRows(name, { ...result, from: undefined }, t);
      if (rows.length) {
        const first = rows[0]!;
        return [
          first.label,
          first.value,
          rows.length > 1 ? '+' + format.number(rows.length - 1) : undefined,
        ]
          .filter(Boolean)
          .join(' ');
      }
      if (name === 'settings_update' && Array.isArray(result.changed)) {
        if (!result.changed.length) return t('chat.application.unchanged');
        const changed = changedSettingNames(result.changed, t);
        if (changed.length) return [t('chat.agentTool.updated'), ...changed].join(' · ');
      }
      return;
    }
    case 'workspace_set': {
      if (result.changed === false) return t('chat.application.unchanged');
      const folder = folderLabel(result.to, t);
      if (!folder || result.changed !== true) return;
      return result.scope === 'agent_default'
        ? t('agent.form.defaultWorkspaceFolder') + ' · ' + folder
        : t('workspace.openCurrent', { name: folder });
    }
    case 'provider_list':
    case 'session_list':
    case 'history_read':
    case 'history_search':
      return resultCount(result.items);
    case 'session_set_model':
      return result.changed === false
        ? t('chat.application.unchanged')
        : modelLabel(result.model_override, t);
    case 'session_rename':
      if (Array.isArray(result.items) && result.items.length)
        return [t('chat.agentTool.updated'), format.number(result.items.length)].join(' · ');
      return;
    case 'session_trash':
      return result.state === 'trash' ? t('chat.application.trashed') : undefined;
    case 'session_restore':
      return result.state === 'active' ? t('trash.restored') : undefined;
  }
}

export function processApplicationSummary(
  tools: readonly ToolMessagePart[],
  t: Translate,
  format: LocaleFormat,
) {
  const last = tools.at(-1);
  if (!last || last.toolRef?.source !== 'builtin' || !isApplicationTool(last.toolRef.capabilityId))
    return;
  // A final receipt cannot stand in for a failed step or an unrelated operation.
  if (
    tools
      .slice(0, -1)
      .some(
        (tool) =>
          tool.state !== 'output-available' ||
          (isRecord(tool.output) && tool.output.isError) ||
          (tool.toolRef?.source === 'meta'
            ? tool.toolRef.name !== 'tool_search'
            : tool.toolRef?.source !== 'builtin' || !isApplicationTool(tool.toolRef.capabilityId)),
      )
  )
    return;
  const summary =
    last.state === 'output-denied'
      ? t('chat.application.notRun')
      : (applicationError(last, t) ?? applicationToolSummary(last, t, format));
  const title = getBuiltInToolTitleKey(last.toolRef.capabilityId);
  if (summary && title) return { title: t(title), summary };
}

export function applicationError(part: ToolMessagePart, t: Translate) {
  if (
    part.state !== 'output-error' ||
    readCherryMeta(part)?.settledByApp ||
    part.toolRef?.source !== 'builtin' ||
    !isApplicationTool(part.toolRef.capabilityId)
  )
    return;
  switch (part.errorCode?.toLowerCase()) {
    case 'profile_changed':
    case 'agent_conflict':
    case 'mcp_conflict':
    case 'conflict':
      return t('chat.application.conflict');
    case 'session_busy':
      return t('chat.application.busy');
    case 'folder_unavailable':
      return t('workspace.unavailableHint');
    case 'agent_managed':
    case 'managed_agent':
      return t('chat.application.managed');
    case 'not_found':
    case 'agent_not_found':
    case 'mcp_not_found':
      return t('chat.application.missing');
    case 'agent_invalid_input':
    case 'invalid_input':
    case 'mcp_invalid_input':
      return t('chat.application.invalid');
    case 'operation_unconfirmed':
    case 'agent_operation_unconfirmed':
    case 'mcp_operation_unconfirmed':
      return t('chat.application.unconfirmed');
    default:
      return t(
        part.toolRef.capabilityId === 'service_connect'
          ? 'chat.connection.failed'
          : 'chat.tool.callError',
      );
  }
}

export function applicationResultRows(
  name: string,
  result: Record<string, unknown>,
  t: Translate,
  format: LocaleFormat,
): ApplicationRow[] {
  if (name === 'diagnose_issue') return diagnosticRows(result, t);
  if (
    name === 'agent_list' ||
    name === 'agent_list_mcp_servers' ||
    name === 'mcp_list_servers' ||
    name === 'mcp_get_server' ||
    name === 'agent_get'
  ) {
    const items =
      name === 'agent_list'
        ? result.items
        : name === 'agent_get'
          ? [result.agent]
          : name === 'mcp_get_server'
            ? [result.server]
            : result.servers;
    if (!Array.isArray(items)) return [];
    return items.flatMap((item) => {
      if (!isRecord(item)) return [];
      const label = toolText(item.name);
      if (!label) return [];
      const key = toolText(item.id) ?? toolText(item.serverId);
      if (name === 'agent_list' || name === 'agent_get')
        return [
          {
            key,
            label,
            value:
              toolText(item.modelName) ??
              (item.model === null ? t('agent.model.none') : modelLabel(item.model, t)) ??
              '',
          },
        ];
      const enabled =
        name === 'agent_list_mcp_servers' ? toolRecord(item.binding)?.enabled : item.isEnabled;
      const value =
        typeof enabled === 'boolean'
          ? t(enabled ? 'agent.tools.serverStatus.enabled' : 'settings.mcp.list.status.disabled')
          : t('settings.provider.config.notSet');
      return [{ key, label, value }];
    });
  }
  if (
    name === 'usage_summary' &&
    result.status === 'ok' &&
    isCount(result.requests) &&
    result.requests > 0
  ) {
    const rows: ApplicationRow[] = [
      { label: t('chat.messageUsage.requests'), value: format.number(result.requests) },
    ];
    if (isCount(result.tokens))
      rows.push({ label: t('aiUsage.tokens'), value: format.number(result.tokens) });
    if (Array.isArray(result.costs))
      for (const cost of result.costs) {
        if (
          isRecord(cost) &&
          isCurrency(cost.currency) &&
          typeof cost.total === 'number' &&
          Number.isFinite(cost.total)
        )
          rows.push({
            label: t('aiUsage.cost'),
            value: format.number(cost.total, { maximumFractionDigits: 8 }) + ' ' + cost.currency,
          });
      }
    if (isCount(result.unpriced_requests) && result.unpriced_requests)
      rows.push({
        label: '',
        value: t('aiUsage.unpricedCalls', { value: format.number(result.unpriced_requests) }),
      });
    return rows;
  }
  if (result.status === 'ok' || (name === 'model_list' && result.status === 'choose')) {
    if ((name === 'model_list' || name === 'provider_list') && Array.isArray(result.items)) {
      return result.items.flatMap((item) => {
        if (!isRecord(item) || !toolText(item.name)) return [];
        const value =
          name === 'model_list'
            ? item.selectable === false
              ? t('settings.model.unavailable')
              : toolText(item.provider)
            : typeof item.enabled === 'boolean'
              ? t(
                  item.enabled
                    ? 'settings.provider.status.enabled'
                    : 'settings.provider.status.disabled',
                )
              : undefined;
        return value ? [{ key: toolText(item.id), label: String(item.name), value }] : [];
      });
    }
    return preferenceRows(name, result, t);
  }
  return [];
}
