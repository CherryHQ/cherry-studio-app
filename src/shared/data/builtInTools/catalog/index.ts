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

import type { AgentToolApproval } from '../../types/agentToolBinding';
import { GENERATE_IMAGE_TOOL_NAME, WEB_FETCH_TOOL_NAME, WEB_SEARCH_TOOL_NAME } from '../names';

export type BuiltInToolPromptRole =
  | 'citableWeb'
  | 'office'
  | 'managedFile'
  | 'fileWorkflow'
  | 'application';

type BuiltInToolSpec = {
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
  /** Needs a default web search provider configured for this capability. */
  requiresWebSearchCapability?: WebSearchCapability;
  /** `read` marks a tool that changes nothing outside the conversation; absent is a write. */
  effect?: 'read';
  /**
   * False keeps main-conversation capabilities (app configuration, global library structure writes,
   * SSH, desktop dispatch, and direct user questions) out of delegated subagents. Absent means
   * delegatable.
   */
  delegatable?: boolean;
  /** Host system prompt groups derived from this tool's presence in the active snapshot. */
  promptRoles?: readonly BuiltInToolPromptRole[];
};

const DEFAULTS = {
  autoApprovalEligible: true,
  permissionScopes: [],
  platforms: null,
  requiresPaintingModel: false,
} as const;

function spec(
  defaultApproval: AgentToolApproval,
  overrides: Partial<Omit<BuiltInToolSpec, 'defaultApproval'>> = {},
): BuiltInToolSpec {
  return { ...DEFAULTS, defaultApproval, ...overrides };
}

/**
 * Reads default to `auto` and mutations to `ask`: a wrong list query wastes a
 * turn, a wrong delete loses the user's data. `generate_image` asks because it
 * spends provider quota, and stays `ask` even under the Agent's global auto
 * mode.
 */
export const BUILT_IN_TOOL_CATALOG = {
  ssh_list_connections: spec('auto', {
    effect: 'read',
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  ssh_execute: spec('auto', {
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  ssh_list_files: spec('auto', {
    effect: 'read',
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  ssh_read_file: spec('auto', {
    effect: 'read',
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  ssh_write_file: spec('auto', {
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  ssh_download_file: spec('auto', {
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  ssh_upload_file: spec('auto', {
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
    delegatable: false,
  }),
  desktop_list_devices: spec('auto', { effect: 'read', delegatable: false }),
  desktop_list_agents: spec('auto', { effect: 'read', delegatable: false }),
  desktop_list_workspaces: spec('auto', { effect: 'read', delegatable: false }),
  desktop_dispatch_task: spec('ask', { autoApprovalEligible: false, delegatable: false }),
  desktop_read_session: spec('auto', { effect: 'read', delegatable: false }),
  agent_set_avatar: spec('ask', { delegatable: false }),
  agent_list_mcp_servers: spec('auto', { effect: 'read', delegatable: false }),
  agent_set_mcp_binding: spec('ask', { autoApprovalEligible: false, delegatable: false }),
  agent_create: spec('ask', { delegatable: false }),
  agent_get: spec('auto', { effect: 'read', delegatable: false }),
  agent_list: spec('auto', { effect: 'read', delegatable: false }),
  agent_update: spec('ask', { delegatable: false }),
  list_installed_skills: spec('auto', { effect: 'read', delegatable: false }),
  ask_user_question: spec('auto', { delegatable: false }),
  calendar_list_collections: spec('auto', {
    permissionScopes: ['calendar.read'],
    effect: 'read',
  }),
  calendar_list_events: spec('auto', {
    permissionScopes: ['calendar.read'],
    effect: 'read',
  }),
  calendar_create_event: spec('ask', {
    permissionScopes: ['calendar.write'],
  }),
  calendar_update_event: spec('ask', {
    permissionScopes: ['calendar.read', 'calendar.write'],
  }),
  calendar_delete_event: spec('ask', {
    permissionScopes: ['calendar.read', 'calendar.write'],
  }),
  reminder_list_collections: spec('auto', {
    permissionScopes: ['reminders.read'],
    platforms: ['ios'],
    effect: 'read',
  }),
  reminder_list_items: spec('auto', {
    permissionScopes: ['reminders.read'],
    platforms: ['ios'],
    effect: 'read',
  }),
  reminder_create_item: spec('ask', {
    permissionScopes: ['reminders.write'],
    platforms: ['ios'],
  }),
  reminder_update_item: spec('ask', {
    permissionScopes: ['reminders.read', 'reminders.write'],
    platforms: ['ios'],
  }),
  reminder_delete_item: spec('ask', {
    permissionScopes: ['reminders.read', 'reminders.write'],
    platforms: ['ios'],
  }),
  health_get_summary: spec('ask', {
    autoApprovalEligible: false,
    permissionScopes: HEALTH_SUMMARY_METRICS.map(healthPermissionScope),
    permissionMatch: 'any',
    platforms: ['ios'],
  }),
  health_list_workouts: spec('ask', {
    autoApprovalEligible: false,
    permissionScopes: ['health.workouts.read'],
    platforms: ['ios'],
  }),
  health_list_data_types: spec('auto', {
    platforms: ['ios'],
  }),
  health_query_data: spec('ask', {
    autoApprovalEligible: false,
    permissionScopes: HEALTH_PERMISSION_SCOPES,
    permissionMatch: 'any',
    platforms: ['ios'],
  }),
  health_get_record: spec('ask', {
    autoApprovalEligible: false,
    permissionScopes: HEALTH_PERMISSION_SCOPES,
    permissionMatch: 'any',
    platforms: ['ios'],
  }),
  location_get_current: spec('auto', {
    permissionScopes: ['location.read'],
    effect: 'read',
  }),
  [WEB_SEARCH_TOOL_NAME]: spec('auto', {
    requiresWebSearchCapability: 'searchKeywords',
    effect: 'read',
    promptRoles: ['citableWeb'],
  }),
  [WEB_FETCH_TOOL_NAME]: spec('auto', {
    requiresWebSearchCapability: 'fetchUrls',
    effect: 'read',
    promptRoles: ['citableWeb'],
  }),
  http_request: spec('ask'),
  browser_open: spec('ask', {
    delegatable: false,
    platforms: ['ios', 'android'],
  }),
  browser_use: spec('auto', {
    delegatable: false,
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
  }),
  browser_capture: spec('ask', {
    delegatable: false,
    autoApprovalEligible: false,
    platforms: ['ios', 'android'],
  }),
  download_file: spec('auto'),
  [GENERATE_IMAGE_TOOL_NAME]: spec('ask', {
    autoApprovalEligible: false,
    requiresPaintingModel: true,
  }),
  edit_file: spec('auto', { promptRoles: ['managedFile'] }),
  inspect_office_file: spec('auto', { effect: 'read', promptRoles: ['office', 'managedFile'] }),
  read_office_content: spec('auto', { effect: 'read', promptRoles: ['office', 'managedFile'] }),
  edit_document: spec('auto', { promptRoles: ['office', 'managedFile'] }),
  edit_workbook: spec('auto', { promptRoles: ['office', 'managedFile'] }),
  edit_presentation: spec('auto', { promptRoles: ['office', 'managedFile'] }),
  create_document: spec('auto', { promptRoles: ['office', 'managedFile'] }),
  create_workbook: spec('auto', { promptRoles: ['office', 'managedFile'] }),
  create_presentation: spec('auto', { promptRoles: ['office', 'managedFile'] }),
  run_office_script: spec('auto', { promptRoles: ['office', 'managedFile'] }),
  list_workspace: spec('auto', { effect: 'read' }),
  find_workspace_files: spec('auto', { effect: 'read' }),
  create_workspace_folder: spec('auto'),
  library_search_files: spec('auto', { effect: 'read' }),
  library_read_file: spec('auto', { effect: 'read' }),
  library_authorize_file: spec('ask', {
    autoApprovalEligible: false,
    effect: 'read',
    delegatable: false,
  }),
  library_list_folders: spec('auto', { effect: 'read' }),
  library_create_folder: spec('ask', { delegatable: false }),
  library_move_item: spec('ask', { delegatable: false }),
  library_rename_item: spec('ask', { delegatable: false }),
  library_trash_item: spec('ask', { delegatable: false }),
  library_list_trash: spec('auto', { effect: 'read' }),
  library_restore_item: spec('ask', { delegatable: false }),
  read_file: spec('auto', { effect: 'read' }),
  search_file_content: spec('auto', { effect: 'read' }),
  scan_text: spec('auto', { effect: 'read', promptRoles: ['fileWorkflow'] }),
  read_archive: spec('auto', { effect: 'read', promptRoles: ['fileWorkflow'] }),
  extract_archive: spec('auto', { promptRoles: ['managedFile', 'fileWorkflow'] }),
  query_data: spec('auto', { effect: 'read', promptRoles: ['fileWorkflow'] }),
  diff_files: spec('auto', { effect: 'read', promptRoles: ['fileWorkflow'] }),
  compare_documents: spec('auto', { effect: 'read', promptRoles: ['fileWorkflow'] }),
  compare_workbooks: spec('auto', { effect: 'read', promptRoles: ['fileWorkflow'] }),
  file_history: spec('ask', {
    delegatable: false,
    autoApprovalEligible: false,
    effect: 'read',
    promptRoles: ['fileWorkflow'],
  }),
  restore_version: spec('ask', {
    delegatable: false,
    autoApprovalEligible: false,
    promptRoles: ['fileWorkflow'],
  }),
  process_pdf: spec('auto', { promptRoles: ['managedFile', 'fileWorkflow'] }),
  read_pdf_page: spec('auto', { effect: 'read', promptRoles: ['fileWorkflow'] }),
  process_image: spec('auto', { promptRoles: ['managedFile', 'fileWorkflow'] }),
  process_media: spec('auto', { promptRoles: ['managedFile', 'fileWorkflow'] }),
  transcribe_audio: spec('auto', { platforms: ['android', 'ios'] }),
  write_file: spec('auto', { promptRoles: ['managedFile'] }),
  mini_app_pack: spec('auto', { promptRoles: ['managedFile'] }),
  mini_app_read: spec('auto', { effect: 'read' }),
  run_js: spec('auto'),
  run_workspace: spec('ask', {
    delegatable: false,
    platforms: ['ios', 'android'],
  }),
  mcp_list_servers: spec('auto', { effect: 'read', delegatable: false }),
  mcp_get_server: spec('auto', { effect: 'read', delegatable: false }),
  mcp_create_server: spec('ask', { autoApprovalEligible: false, delegatable: false }),
  mcp_update_server: spec('ask', { autoApprovalEligible: false, delegatable: false }),
  history_search: spec('ask', {
    effect: 'read',
    delegatable: false,
    autoApprovalEligible: false,
    promptRoles: ['application'],
  }),
  history_read: spec('ask', {
    effect: 'read',
    delegatable: false,
    autoApprovalEligible: false,
    promptRoles: ['application'],
  }),
  session_list: spec('auto', { effect: 'read', delegatable: false, promptRoles: ['application'] }),
  session_rename: spec('ask', { delegatable: false, promptRoles: ['application'] }),
  session_set_model: spec('ask', {
    delegatable: false,
    autoApprovalEligible: false,
    promptRoles: ['application'],
  }),
  session_trash: spec('ask', {
    delegatable: false,
    autoApprovalEligible: false,
    promptRoles: ['application'],
  }),
  session_restore: spec('ask', {
    delegatable: false,
    autoApprovalEligible: false,
    promptRoles: ['application'],
  }),
  model_list: spec('auto', { effect: 'read', delegatable: false, promptRoles: ['application'] }),
  provider_list: spec('auto', { effect: 'read', delegatable: false, promptRoles: ['application'] }),
  settings_get: spec('auto', { effect: 'read', delegatable: false, promptRoles: ['application'] }),
  settings_update: spec('ask', { delegatable: false, promptRoles: ['application'] }),
  usage_summary: spec('auto', { effect: 'read', delegatable: false, promptRoles: ['application'] }),
  workspace_get: spec('auto', { effect: 'read', delegatable: false, promptRoles: ['application'] }),
  workspace_set: spec('ask', {
    delegatable: false,
    autoApprovalEligible: false,
    promptRoles: ['application'],
  }),
  diagnose_issue: spec('ask', {
    delegatable: false,
    autoApprovalEligible: false,
    promptRoles: ['application'],
  }),
  service_connect: spec('auto', {
    delegatable: false,
    autoApprovalEligible: false,
    promptRoles: ['application'],
  }),
} as const satisfies Record<string, BuiltInToolSpec>;

export type BuiltInToolCapabilityId = keyof typeof BUILT_IN_TOOL_CATALOG;

export type BuiltInToolDescriptor = BuiltInToolSpec & {
  capabilityId: BuiltInToolCapabilityId;
};

export const BUILT_IN_TOOL_CAPABILITY_IDS = Object.keys(
  BUILT_IN_TOOL_CATALOG,
) as readonly BuiltInToolCapabilityId[];

export const BUILT_IN_TOOL_DESCRIPTORS: readonly BuiltInToolDescriptor[] =
  BUILT_IN_TOOL_CAPABILITY_IDS.map((capabilityId) => ({
    capabilityId,
    ...BUILT_IN_TOOL_CATALOG[capabilityId],
  }));

function promptRoleIds(role: BuiltInToolPromptRole): ReadonlySet<string> {
  return new Set(
    BUILT_IN_TOOL_DESCRIPTORS.flatMap((descriptor) =>
      descriptor.promptRoles?.includes(role) ? [descriptor.capabilityId] : [],
    ),
  );
}

const PROMPT_ROLE_TOOL_IDS: Readonly<Record<BuiltInToolPromptRole, ReadonlySet<string>>> = {
  application: promptRoleIds('application'),
  citableWeb: promptRoleIds('citableWeb'),
  office: promptRoleIds('office'),
  managedFile: promptRoleIds('managedFile'),
  fileWorkflow: promptRoleIds('fileWorkflow'),
};

export function builtInToolsWithPromptRole(role: BuiltInToolPromptRole): ReadonlySet<string> {
  return PROMPT_ROLE_TOOL_IDS[role];
}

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
