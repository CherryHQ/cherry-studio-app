import type { LocaleFormat, TextKey, Translate } from '@/frontend/i18n';
import { builtInToolsWithPromptRole } from '@/shared/data/builtInTools/catalog';
import { UNIQUE_MODEL_ID_SEPARATOR } from '@/shared/data/types/model';
import { APP_LANGUAGES } from '@/shared/utils/languages';

const managementTools = new Set([
  'agent_get',
  'agent_list',
  'agent_create',
  'agent_update',
  'agent_set_avatar',
  'agent_list_mcp_servers',
  'agent_set_mcp_binding',
  'mcp_list_servers',
  'mcp_get_server',
  'mcp_create_server',
  'mcp_update_server',
]);

export function isApplicationTool(name: string | undefined): name is string {
  return (
    !!name && (builtInToolsWithPromptRole('application').has(name) || managementTools.has(name))
  );
}

type Data = Record<string, unknown>;
export type ApplicationRow = { key?: string; label: string; value: string };

export function toolRecord(value: unknown): Data | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Data)
    : undefined;
}

export function toolText(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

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

export function modelLabel(value: unknown, t: Translate) {
  if (value === null) return t('remoteAgent.followAgentModel');
  return toolText(value)?.replace(UNIQUE_MODEL_ID_SEPARATOR, ' / ');
}

function settingLabel(field: string, value: unknown, t: Translate) {
  switch (field) {
    case 'theme':
      if (value === 'system' || value === 'light' || value === 'dark')
        return t(`settings.options.theme.${value}`);
      return;
    case 'font_size_step':
      if (value === 0) return t('settings.fontSize.level.standard');
      if (value === 1) return t('settings.fontSize.level.large');
      if (value === 2) return t('settings.fontSize.level.extraLarge');
      return;
    case 'language':
      return value === null
        ? t('settings.language.system')
        : APP_LANGUAGES.find((item) => item.value === value)?.label;
    case 'haptics':
    case 'auto_collapse':
    case 'keep_screen_on':
      return typeof value === 'boolean'
        ? t(value ? 'chat.interactive.on' : 'chat.interactive.off')
        : undefined;
    default:
      if (value === null)
        return t(
          field === 'naming_model' || field === 'translate_model'
            ? 'settings.model.naming.useDefault'
            : 'settings.provider.config.notSet',
        );
      return modelLabel(value, t);
  }
}

export function folderLabel(folder: unknown, t: Translate) {
  if (folder === null) return t('workspace.none');
  const data = toolRecord(folder);
  return data?.available === false ? t('workspace.unavailable') : toolText(data?.name);
}

function transition(before: string | undefined, after: string) {
  return before && before !== after ? `${before} → ${after}` : after;
}

/** Only approved previews and stored receipts carry verified previous values. */
export function preferenceRows(name: string, data: Data, t: Translate): ApplicationRow[] {
  const rows: ApplicationRow[] = [];
  function add(label: TextKey, value?: string) {
    if (value) rows.push({ label: t(label), value });
  }
  if (name === 'settings_get' || name === 'settings_update') {
    const before = toolRecord(data.from);
    const after = toolRecord(name === 'settings_get' ? data.values : data.to);
    const fields = name === 'settings_get' ? Object.keys(after ?? {}) : data.changed;
    if (!Array.isArray(fields)) return [];
    for (const field of fields) {
      if (typeof field !== 'string' || !Object.hasOwn(names, field)) continue;
      const value = settingLabel(field, after?.[field], t);
      if (value) add(names[field], transition(settingLabel(field, before?.[field], t), value));
    }
  } else if (name === 'workspace_get') {
    add('chat.application.turn', folderLabel(data.current_turn, t));
    add('navigation.sessions', folderLabel(toolRecord(data.session)?.folder, t));
    add(
      'agent.form.defaultWorkspaceFolder',
      folderLabel(toolRecord(data.agent)?.default_folder, t),
    );
  } else if (name === 'workspace_set') {
    const to = folderLabel(data.to, t);
    if (to)
      add(
        data.scope === 'agent_default'
          ? 'agent.form.defaultWorkspaceFolder'
          : 'desktopDispatch.approval.workspace',
        transition(folderLabel(data.from, t), to),
      );
  }
  return rows;
}

export function changedSettingNames(fields: unknown[], t: Translate) {
  return fields.flatMap((key) =>
    typeof key === 'string' && Object.hasOwn(names, key) ? [t(names[key])] : [],
  );
}

function timeWindow(data: Data, format: LocaleFormat) {
  const day = (raw: unknown) => {
    const date = typeof raw === 'string' && raw.includes('T') ? Date.parse(raw) : NaN;
    if (!Number.isFinite(date)) return;
    const options = { year: 'numeric', month: 'short', day: 'numeric' } as const;
    if (typeof data.time_zone === 'string' && data.time_zone !== 'local') {
      try {
        return format.date(date, { ...options, timeZone: data.time_zone });
      } catch {
        // A restored device may not recognize the originating time zone.
        return new Date(date).toISOString();
      }
    }
    return format.date(date, options);
  };
  const from = day(data.from);
  const through = day(data.through);
  if (data.through_only === true && through) return '≤ ' + through;
  if (from && through) return from === through ? from : [from, through].join(' – ');
}

export function approvalRows(name: string, data: Data, t: Translate, format: LocaleFormat) {
  const rows = preferenceRows(name, data, t);
  let note: string | undefined;
  let details = false;
  let instructions: string | undefined;
  const add = (label: TextKey, value: unknown) => {
    const text = toolText(value);
    if (text) rows.push({ label: t(label), value: text });
  };
  const target = () =>
    add(
      'agent.list.title',
      data.agent_id === 'current' ? t('chat.tool.approval.currentAgent') : data.agent_id,
    );
  switch (name) {
    case 'settings_update':
      if (!Array.isArray(data.changed) || data.changed.length !== rows.length) return;
      if (!rows.length) note = t('chat.application.unchanged');
      else if (data.changed.includes('default_model')) note = t('chat.application.defaultModel');
      break;
    case 'workspace_set':
      if (!rows.length) return;
      if (toolText(data.target_name))
        rows.unshift({
          label: t(data.scope === 'agent_default' ? 'agent.list.title' : 'navigation.sessions'),
          value: String(data.target_name),
        });
      note = t(
        data.scope === 'agent_default'
          ? 'chat.application.newSessions'
          : 'chat.application.nextTurn',
      );
      details =
        data.target_name === data.target_id ||
        (toolRecord(data.from)?.name === toolRecord(data.to)?.name && !!data.to);
      break;
    case 'workspace_get':
      if (data.agent_id) target();
      add('navigation.sessions', data.session_id);
      break;
    case 'session_rename':
      if (!Array.isArray(data.items)) return;
      for (const item of data.items) {
        const old = toolText(toolRecord(item)?.from);
        const next = toolText(toolRecord(item)?.to);
        if (!old || !next) return;
        rows.push({ key: toolText(toolRecord(item)?.id), label: '', value: transition(old, next) });
      }
      break;
    case 'session_set_model': {
      const after = modelLabel(data.to, t);
      if (!after) return;
      add('navigation.sessions', data.session);
      add('agent.form.model', transition(modelLabel(data.from, t), after));
      note = t('chat.application.nextTurn');
      break;
    }
    case 'session_trash':
      add('navigation.sessions', data.title);
      note = t(data.detach_forks ? 'chat.application.trashForks' : 'chat.application.trashTasks');
      break;
    case 'session_restore':
      add('navigation.sessions', data.title);
      if (data.restore_agent) note = t('chat.application.restoreAgent');
      break;
    case 'session_list':
      note = t('chat.application.sessionScope');
      if (data.agent_id) target();
      add(
        'navigation.sessions',
        data.state === 'trash'
          ? t('trash.settingsTitle')
          : (data.session_id ?? (data.agent_id ? undefined : t('session.list.title'))),
      );
      add('navigation.search', data.query);
      if (data.from || data.through)
        add(
          'aiUsage.timeRange',
          [toolText(data.from), toolText(data.through)].filter(Boolean).join(' – '),
        );
      details = !!(data.period || data.cursor || data.limit);
      break;
    case 'history_search':
    case 'history_read':
      if (data.agent_id) target();
      add(
        'navigation.sessions',
        data.scope === 'all_visible_chats' ? t('session.list.title') : data.session_id,
      );
      add('navigation.search', data.query);
      if (
        data.through_only === true ||
        (typeof data.from === 'string' && Date.parse(data.from) > 0)
      )
        add('aiUsage.timeRange', timeWindow(data, format));
      note = t(
        name === 'history_search'
          ? 'chat.application.shareExcerpts'
          : 'chat.application.shareMessages',
      );
      details = !!(
        data.message_id ||
        data.cursor ||
        data.role ||
        data.limit ||
        data.session_id ||
        data.agent_id
      );
      break;
    case 'mcp_create_server':
    case 'mcp_update_server': {
      const creating = name === 'mcp_create_server';
      const fields = creating ? data : toolRecord(data.changes);
      if (!creating) add('settings.mcp.defaultName', data.server_id);
      add('settings.mcp.fields.name', fields?.name);
      const address = toolText(fields?.endpointUrl);
      if (address) {
        let safe = false;
        try {
          const url = new URL(address);
          safe =
            ['http:', 'https:'].includes(url.protocol) &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash;
        } catch {
          /* Show the validation message without echoing private input. */
        }
        add(
          'settings.mcp.fields.endpointUrl',
          safe ? address : t('settings.mcp.fields.endpointUrlInvalid'),
        );
        if (!creating) note = t('chat.application.endpointReset');
      }
      if (creating || typeof fields?.isEnabled === 'boolean')
        add(
          'settings.deviceConnections.statusLabel',
          t(
            fields?.isEnabled
              ? 'agent.tools.serverStatus.enabled'
              : 'settings.mcp.list.status.disabled',
          ),
        );
      if (Array.isArray(fields?.disabledTools))
        add(
          'chat.application.disabledTools',
          fields.disabledTools.filter((tool) => typeof tool === 'string').join(', ') ||
            t('agent.create.wizard.none'),
        );
      break;
    }
    case 'agent_create':
    case 'agent_update':
    case 'agent_set_avatar': {
      const changes = name === 'agent_create' ? data : toolRecord(data.changes);
      target();
      add('agent.form.name', changes?.name);
      add('agent.form.model', modelLabel(changes?.model, t));
      const mode = changes?.mode;
      if (mode === 'pure' || mode === 'minimal' || mode === 'standard')
        add('agent.mode.title', t(`agent.mode.${mode}.label`));
      const policy = changes?.toolApprovalMode;
      if (policy === 'auto' || policy === 'default') {
        add('agent.toolApproval.title', t(`agent.toolApproval.mode.${policy}.label`));
        if (policy === 'auto') note = t('agent.toolApproval.mode.auto.description');
      }
      if (typeof changes?.instructions === 'string') {
        if (changes.instructions.trim()) instructions = changes.instructions;
        else add('agent.form.instructions', t('agent.create.wizard.none'));
      }
      if (Array.isArray(changes?.skills)) {
        for (const skill of changes.skills) {
          const item = toolRecord(skill);
          if (!item) return;
          add(
            item.state === 'removed'
              ? 'common.remove'
              : item.state === 'enabled'
                ? 'settings.mcp.enableServer'
                : 'settings.mcp.disableServer',
            item.skillId,
          );
        }
      }
      details = name === 'agent_set_avatar';
      break;
    }
  }
  return rows.length || note ? { rows, note, details, instructions } : undefined;
}
