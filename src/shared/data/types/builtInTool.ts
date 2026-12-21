/**
 * The built-in tool catalog.
 *
 * One list read by the Mobile Agent Host to resolve system capabilities into a
 * per-turn `RuntimeTool[]` snapshot.
 *
 * A descriptor states only what is true everywhere. Whether a tool can actually
 * run this turn depends on model support, platform, OS permission, and
 * application configuration.
 */

import type { AgentToolRef } from '@/shared/contracts/agent';
import { HEALTH_SUMMARY_METRICS } from '@/shared/contracts/health';
import {
  type DevicePermissionScope,
  HEALTH_PERMISSION_SCOPES,
  healthPermissionScope,
} from '@/shared/contracts/permissions';
import type { WebSearchCapability } from '@/shared/data/types/webSearch';

import type { AgentToolApproval } from './agentToolBinding';
import {
  AVATAR_PACK_TOOL_NAME,
  GENERATE_IMAGE_TOOL_NAME,
  WEB_FETCH_TOOL_NAME,
  WEB_SEARCH_TOOL_NAME,
} from './builtInToolNames';

export const BUILT_IN_TOOL_CAPABILITY_IDS = [
  'agent_set_avatar',
  AVATAR_PACK_TOOL_NAME,
  'agent_list_mcp_servers',
  'agent_set_mcp_binding',
  'agent_create',
  'agent_get',
  'agent_list',
  'agent_update',
  'list_installed_skills',
  'ask_user_question',
  'calendar_create_event',
  'calendar_delete_event',
  'calendar_list_collections',
  'calendar_list_events',
  'calendar_update_event',
  'create_document',
  'create_presentation',
  'create_workbook',
  'edit_document',
  'edit_file',
  'edit_presentation',
  'edit_workbook',
  'list_workspace',
  'find_workspace_files',
  'create_workspace_folder',
  'library_search_files',
  'library_read_file',
  'library_list_folders',
  'library_create_folder',
  'library_move_item',
  'library_rename_item',
  'library_trash_item',
  'library_list_trash',
  'library_restore_item',
  GENERATE_IMAGE_TOOL_NAME,
  'download_file',
  'health_get_summary',
  'health_list_workouts',
  'health_list_data_types',
  'health_query_data',
  'health_get_record',
  'http_request',
  'inspect_office_file',
  'location_get_current',
  'phone_list_apps',
  'phone_run_task',
  'read_file',
  'search_file_content',
  'read_office_content',
  'run_office_script',
  'reminder_create_item',
  'reminder_delete_item',
  'reminder_list_collections',
  'reminder_list_items',
  'reminder_update_item',
  'run_js',
  'transcribe_audio',
  'ssh_list_connections',
  'ssh_execute',
  'ssh_list_files',
  'ssh_read_file',
  'ssh_write_file',
  'ssh_download_file',
  'ssh_upload_file',
  'desktop_list_devices',
  'desktop_list_agents',
  'desktop_list_workspaces',
  'desktop_dispatch_task',
  'desktop_read_session',
  WEB_FETCH_TOOL_NAME,
  WEB_SEARCH_TOOL_NAME,
  'write_file',
  'mcp_list_servers',
  'mcp_get_server',
  'mcp_create_server',
  'mcp_update_server',
] as const;

export type BuiltInToolCapabilityId = (typeof BUILT_IN_TOOL_CAPABILITY_IDS)[number];

export type BuiltInToolDescriptor = {
  capabilityId: BuiltInToolCapabilityId;
  /** Application-owned approval policy shared by every Agent. */
  defaultApproval: AgentToolApproval;
  /**
   * False keeps the Agent's global `auto` approval mode from promoting this
   * tool's `ask`: enabling a capability is not consent to spend or destroy.
   */
  autoApprovalEligible: boolean;
  /** OS scopes that must be usable or requestable before the tool is offered. */
  permissionScopes: readonly DevicePermissionScope[];
  /** Summaries can use independently authorized metrics; other tools require every scope. */
  permissionMatch?: 'any';
  /** `null` means every platform. */
  platforms: readonly ('android' | 'ios')[] | null;
  /** Needs a drawing model configured in Settings > Model. */
  requiresPaintingModel: boolean;
  /** Needs a drawing model supporting transparent backgrounds for mobile motion avatars. */
  requiresAvatarMotionModel?: boolean;
  /** Needs a default web search provider configured for this capability. */
  requiresWebSearchCapability?: WebSearchCapability;
  /** `read` marks a tool that changes nothing outside the conversation; absent is a write. */
  effect?: 'read';
  /**
   * False keeps main-conversation capabilities (app configuration, global library structure writes,
   * SSH, desktop dispatch, phone control, and direct user questions) out of delegated subagents.
   * Absent means delegatable.
   */
  delegatable?: boolean;
};

const DEFAULTS = {
  autoApprovalEligible: true,
  permissionScopes: [],
  platforms: null,
  requiresPaintingModel: false,
} as const;

function describe(
  capabilityId: BuiltInToolCapabilityId,
  defaultApproval: AgentToolApproval,
  overrides: Partial<Omit<BuiltInToolDescriptor, 'capabilityId' | 'defaultApproval'>> = {},
): BuiltInToolDescriptor {
  return { ...DEFAULTS, capabilityId, defaultApproval, ...overrides };
}

/**
 * Reads default to `auto` and mutations to `ask`: a wrong list query wastes a
 * turn, a wrong delete loses the user's data. `generate_image` asks because it
 * spends provider quota, and stays `ask` even under the Agent's global auto
 * mode.
 */
export const BUILT_IN_TOOL_DESCRIPTORS: readonly BuiltInToolDescriptor[] = [
  describe('ssh_list_connections', 'auto', {
    effect: 'read',
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  describe('ssh_execute', 'auto', {
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  describe('ssh_list_files', 'auto', {
    effect: 'read',
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  describe('ssh_read_file', 'auto', {
    effect: 'read',
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  describe('ssh_write_file', 'auto', {
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  describe('ssh_download_file', 'auto', {
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  describe('ssh_upload_file', 'auto', {
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  describe('desktop_list_devices', 'auto', { effect: 'read', delegatable: false }),
  describe('desktop_list_agents', 'auto', { effect: 'read', delegatable: false }),
  describe('desktop_list_workspaces', 'auto', { effect: 'read', delegatable: false }),
  describe('desktop_dispatch_task', 'ask', { autoApprovalEligible: false, delegatable: false }),
  describe('desktop_read_session', 'auto', { effect: 'read', delegatable: false }),
  describe('agent_set_avatar', 'ask', { delegatable: false }),
  describe('agent_list_mcp_servers', 'auto', { effect: 'read', delegatable: false }),
  describe('agent_set_mcp_binding', 'ask', { autoApprovalEligible: false, delegatable: false }),
  describe('agent_create', 'ask', { delegatable: false }),
  describe('agent_get', 'auto', { effect: 'read', delegatable: false }),
  describe('agent_list', 'auto', { effect: 'read', delegatable: false }),
  describe('agent_update', 'ask', { delegatable: false }),
  describe('list_installed_skills', 'auto', { effect: 'read', delegatable: false }),
  describe('ask_user_question', 'auto', { delegatable: false }),
  describe('calendar_list_collections', 'auto', {
    permissionScopes: ['calendar.read'],
    effect: 'read',
  }),
  describe('calendar_list_events', 'auto', {
    permissionScopes: ['calendar.read'],
    effect: 'read',
  }),
  describe('calendar_create_event', 'ask', {
    permissionScopes: ['calendar.write'],
  }),
  describe('calendar_update_event', 'ask', {
    permissionScopes: ['calendar.read', 'calendar.write'],
  }),
  describe('calendar_delete_event', 'ask', {
    permissionScopes: ['calendar.read', 'calendar.write'],
  }),
  describe('reminder_list_collections', 'auto', {
    permissionScopes: ['reminders.read'],
    platforms: ['ios'],
    effect: 'read',
  }),
  describe('reminder_list_items', 'auto', {
    permissionScopes: ['reminders.read'],
    platforms: ['ios'],
    effect: 'read',
  }),
  describe('reminder_create_item', 'ask', {
    permissionScopes: ['reminders.write'],
    platforms: ['ios'],
  }),
  describe('reminder_update_item', 'ask', {
    permissionScopes: ['reminders.read', 'reminders.write'],
    platforms: ['ios'],
  }),
  describe('reminder_delete_item', 'ask', {
    permissionScopes: ['reminders.read', 'reminders.write'],
    platforms: ['ios'],
  }),
  describe('health_get_summary', 'ask', {
    autoApprovalEligible: false,
    permissionScopes: HEALTH_SUMMARY_METRICS.map(healthPermissionScope),
    permissionMatch: 'any',
    platforms: ['ios'],
  }),
  describe('health_list_workouts', 'ask', {
    autoApprovalEligible: false,
    permissionScopes: ['health.workouts.read'],
    platforms: ['ios'],
  }),
  describe('health_list_data_types', 'auto', {
    platforms: ['ios'],
  }),
  ...(['health_query_data', 'health_get_record'] as const).map((id) =>
    describe(id, 'ask', {
      autoApprovalEligible: false,
      permissionScopes: HEALTH_PERMISSION_SCOPES,
      permissionMatch: 'any',
      platforms: ['ios'],
    }),
  ),
  describe('location_get_current', 'auto', {
    permissionScopes: ['location.read'],
    effect: 'read',
  }),
  describe('phone_list_apps', 'auto', {
    platforms: ['android'],
    effect: 'read',
    delegatable: false,
  }),
  describe('phone_run_task', 'ask', {
    delegatable: false,
    platforms: ['android'],
    autoApprovalEligible: false,
  }),
  describe(WEB_SEARCH_TOOL_NAME, 'auto', {
    requiresWebSearchCapability: 'searchKeywords',
    effect: 'read',
  }),
  describe(WEB_FETCH_TOOL_NAME, 'auto', {
    requiresWebSearchCapability: 'fetchUrls',
    effect: 'read',
  }),
  describe('http_request', 'ask'),
  describe('download_file', 'auto'),
  describe(GENERATE_IMAGE_TOOL_NAME, 'ask', {
    autoApprovalEligible: false,
    requiresPaintingModel: true,
  }),
  describe(AVATAR_PACK_TOOL_NAME, 'auto', {
    requiresPaintingModel: true,
    requiresAvatarMotionModel: true,
  }),
  describe('edit_file', 'auto'),
  describe('inspect_office_file', 'auto', { effect: 'read' }),
  describe('read_office_content', 'auto', { effect: 'read' }),
  describe('edit_document', 'auto'),
  describe('edit_workbook', 'auto'),
  describe('edit_presentation', 'auto'),
  describe('create_document', 'auto'),
  describe('create_workbook', 'auto'),
  describe('create_presentation', 'auto'),
  describe('run_office_script', 'auto'),
  describe('list_workspace', 'auto', { effect: 'read' }),
  describe('find_workspace_files', 'auto', { effect: 'read' }),
  describe('create_workspace_folder', 'auto'),
  describe('library_search_files', 'auto', { effect: 'read' }),
  describe('library_read_file', 'auto', { effect: 'read' }),
  describe('library_list_folders', 'auto', { effect: 'read' }),
  describe('library_create_folder', 'ask', { delegatable: false }),
  describe('library_move_item', 'ask', { delegatable: false }),
  describe('library_rename_item', 'ask', { delegatable: false }),
  describe('library_trash_item', 'ask', { delegatable: false }),
  describe('library_list_trash', 'auto', { effect: 'read' }),
  describe('library_restore_item', 'ask', { delegatable: false }),
  describe('read_file', 'auto', { effect: 'read' }),
  describe('search_file_content', 'auto', { effect: 'read' }),
  describe('transcribe_audio', 'auto', { platforms: ['android', 'ios'] }),
  describe('write_file', 'auto'),
  describe('run_js', 'auto'),
  describe('mcp_list_servers', 'auto', { effect: 'read', delegatable: false }),
  describe('mcp_get_server', 'auto', { effect: 'read', delegatable: false }),
  describe('mcp_create_server', 'ask', { autoApprovalEligible: false, delegatable: false }),
  describe('mcp_update_server', 'ask', { autoApprovalEligible: false, delegatable: false }),
];

const NON_DELEGATABLE_TOOL_IDS = new Set<string>(
  BUILT_IN_TOOL_DESCRIPTORS.flatMap((descriptor) =>
    descriptor.delegatable === false ? [descriptor.capabilityId] : [],
  ),
);

/** Main-conversation capabilities never enter delegated subagent snapshots. */
export function isDelegatableBuiltInCapability(capabilityId: string): boolean {
  return !NON_DELEGATABLE_TOOL_IDS.has(capabilityId);
}

const HEALTH_TOOL_IDS = new Set<string>(
  BUILT_IN_TOOL_CAPABILITY_IDS.filter((id) => id.startsWith('health_')),
);

/** Approvals for these tools must disclose the receiving model service in the app. */
export function isHealthToolRef(toolRef: AgentToolRef): boolean {
  return toolRef.source === 'builtin' && HEALTH_TOOL_IDS.has(toolRef.capabilityId);
}
