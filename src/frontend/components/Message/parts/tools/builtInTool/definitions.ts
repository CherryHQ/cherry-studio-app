import {
  isBuiltInToolTitleName,
  type BuiltInToolTitleName,
} from '@/shared/data/builtInTools/titles';

export type BuiltInToolIconName =
  | 'calendar'
  | 'code'
  | 'fileEdit'
  | 'fileText'
  | 'health'
  | 'image'
  | 'location'
  | 'reminders'
  | 'web';

export const builtInToolIconNames = {
  history_search: 'fileText',
  history_read: 'fileText',
  session_list: 'fileText',
  session_rename: 'fileEdit',
  session_set_model: 'fileEdit',
  session_trash: 'fileEdit',
  session_restore: 'fileEdit',
  model_list: 'fileText',
  provider_list: 'fileText',
  settings_get: 'fileText',
  settings_update: 'fileEdit',
  usage_summary: 'fileText',
  workspace_get: 'fileText',
  workspace_set: 'fileEdit',
  service_connect: 'fileEdit',
  diagnose_issue: 'web',
  ssh_list_connections: 'fileText',
  ssh_execute: 'code',
  ssh_list_files: 'fileText',
  ssh_read_file: 'fileText',
  ssh_write_file: 'fileEdit',
  ssh_download_file: 'fileText',
  ssh_upload_file: 'fileEdit',
  desktop_list_devices: 'web',
  desktop_list_agents: 'web',
  desktop_list_workspaces: 'fileText',
  desktop_dispatch_task: 'code',
  desktop_read_session: 'fileText',
  inspect_office_file: 'fileText',
  read_office_content: 'fileText',
  edit_document: 'fileEdit',
  edit_workbook: 'fileEdit',
  edit_presentation: 'fileEdit',
  create_document: 'fileText',
  create_workbook: 'fileText',
  create_presentation: 'fileText',
  run_office_script: 'fileText',
  list_workspace: 'fileText',
  find_workspace_files: 'fileText',
  create_workspace_folder: 'fileEdit',
  library_search_files: 'fileText',
  library_read_file: 'fileText',
  library_authorize_file: 'fileText',
  library_list_folders: 'fileText',
  library_create_folder: 'fileEdit',
  library_move_item: 'fileEdit',
  library_rename_item: 'fileEdit',
  library_trash_item: 'fileEdit',
  library_list_trash: 'fileText',
  library_restore_item: 'fileEdit',
  create_skill: 'fileText',
  adapt_skill: 'fileEdit',
  find_skills: 'fileText',
  install_skill: 'fileText',
  list_local_skills: 'fileText',
  list_installed_skills: 'fileText',
  load_skill: 'fileText',
  list_skill_files: 'fileText',
  read_skill_file: 'fileText',
  agent_set_avatar: 'fileEdit',
  agent_list_mcp_servers: 'fileText',
  agent_set_mcp_binding: 'fileEdit',
  agent_create: 'fileEdit',
  agent_update: 'fileEdit',
  agent_get: 'fileText',
  agent_list: 'fileText',
  mcp_list_servers: 'fileText',
  mcp_get_server: 'fileText',
  mcp_create_server: 'fileEdit',
  mcp_update_server: 'fileEdit',
  ask_user_question: 'reminders',
  calendar_create_event: 'calendar',
  reminder_create_item: 'reminders',
  calendar_delete_event: 'calendar',
  reminder_delete_item: 'reminders',
  location_get_current: 'location',
  health_list_data_types: 'health',
  health_query_data: 'health',
  health_get_record: 'health',
  health_get_summary: 'health',
  calendar_list_events: 'calendar',
  calendar_list_collections: 'calendar',
  reminder_list_collections: 'reminders',
  reminder_list_items: 'reminders',
  health_list_workouts: 'health',
  calendar_update_event: 'calendar',
  reminder_update_item: 'reminders',
  edit_file: 'fileEdit',
  read_file: 'fileText',
  search_file_content: 'fileText',
  scan_text: 'fileText',
  read_archive: 'fileText',
  extract_archive: 'fileText',
  query_data: 'fileText',
  diff_files: 'fileText',
  compare_documents: 'fileText',
  compare_workbooks: 'fileText',
  file_history: 'fileText',
  restore_version: 'fileText',
  process_pdf: 'fileText',
  read_pdf_page: 'fileText',
  process_image: 'fileText',
  process_media: 'fileText',
  write_file: 'fileText',
  mini_app_pack: 'code',
  mini_app_read: 'fileText',
  transcribe_audio: 'fileText',
  browser_open: 'web',
  browser_use: 'web',
  browser_capture: 'web',
  download_file: 'fileText',
  generate_image: 'image',
  web_search: 'web',
  run_js: 'code',
  run_workspace: 'code',
  codemode: 'code',
  web_fetch: 'web',
  http_request: 'web',
} as const satisfies Record<BuiltInToolTitleName, BuiltInToolIconName>;

export type BuiltInToolRendererKind =
  | 'agentMutation'
  | 'browser'
  | 'editFile'
  | 'generateImage'
  | 'generic'
  | 'miniAppPack'
  | 'readFile'
  | 'runJs'
  | 'skill'
  | 'sshExecute'
  | 'transcribeAudio'
  | 'userQuestion'
  | 'writeFile';

export type BuiltInToolPlacementRule =
  | 'browserReceipt'
  | 'process'
  | 'body'
  | 'bodyOnOutput'
  | 'bodyWhileGenerating'
  | 'dispatchesOnOutput';

export type BuiltInToolPresentation = {
  readonly icon: BuiltInToolIconName;
  readonly renderer: BuiltInToolRendererKind;
  readonly placement: BuiltInToolPlacementRule;
};

const BUILT_IN_TOOL_SPECIAL_PRESENTATIONS: Partial<
  Record<BuiltInToolTitleName, Partial<Omit<BuiltInToolPresentation, 'icon'>>>
> = {
  desktop_dispatch_task: { placement: 'dispatchesOnOutput' },
  load_skill: { renderer: 'skill' },
  find_skills: { renderer: 'skill' },
  install_skill: { renderer: 'skill' },
  adapt_skill: { renderer: 'skill', placement: 'bodyOnOutput' },
  write_file: { renderer: 'writeFile' },
  mini_app_pack: { renderer: 'miniAppPack', placement: 'bodyOnOutput' },
  edit_file: { renderer: 'editFile' },
  read_file: { renderer: 'readFile' },
  transcribe_audio: { renderer: 'transcribeAudio' },
  run_js: { renderer: 'runJs' },
  codemode: { renderer: 'runJs' },
  run_office_script: { renderer: 'runJs' },
  browser_open: { renderer: 'browser', placement: 'browserReceipt' },
  browser_use: { renderer: 'browser', placement: 'browserReceipt' },
  browser_capture: { renderer: 'browser', placement: 'browserReceipt' },
  ssh_execute: { renderer: 'sshExecute' },
  generate_image: { renderer: 'generateImage', placement: 'bodyWhileGenerating' },
  ask_user_question: { renderer: 'userQuestion', placement: 'body' },
  agent_create: { renderer: 'agentMutation', placement: 'bodyOnOutput' },
  agent_update: { renderer: 'agentMutation', placement: 'bodyOnOutput' },
};

export function getBuiltInToolPresentation(toolName: string): BuiltInToolPresentation | undefined {
  if (!isBuiltInToolTitleName(toolName)) return undefined;
  const special = BUILT_IN_TOOL_SPECIAL_PRESENTATIONS[toolName];
  return {
    icon: builtInToolIconNames[toolName],
    renderer: special?.renderer ?? 'generic',
    placement: special?.placement ?? 'process',
  };
}
