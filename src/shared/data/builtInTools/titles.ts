import type { BuiltInToolCapabilityId } from './catalog';

/** Skill and Code Mode tools are named by the Host rather than the capability catalog. */
type HostToolName =
  | 'adapt_skill'
  | 'codemode'
  | 'create_skill'
  | 'find_skills'
  | 'install_skill'
  | 'list_local_skills'
  | 'list_skill_files'
  | 'load_skill'
  | 'read_skill_file';

export type BuiltInToolTitleName = BuiltInToolCapabilityId | HostToolName;

/** Title keys shared by the chat transcript and background activity surfaces. */
export const BUILT_IN_TOOL_TITLE_KEYS = {
  history_search: 'chat.builtinTool.app.history.search',
  history_read: 'chat.builtinTool.app.history.read',
  session_list: 'chat.builtinTool.app.session.list',
  session_rename: 'chat.builtinTool.app.session.rename',
  session_set_model: 'chat.builtinTool.app.session.setModel',
  session_trash: 'chat.builtinTool.app.session.trash',
  session_restore: 'chat.builtinTool.app.session.restore',
  model_list: 'chat.builtinTool.app.model.list',
  provider_list: 'chat.builtinTool.app.provider.list',
  settings_get: 'chat.builtinTool.app.settings.get',
  settings_update: 'chat.builtinTool.app.settings.update',
  usage_summary: 'chat.builtinTool.app.usage.summary',
  workspace_get: 'chat.builtinTool.app.workspace.get',
  workspace_set: 'chat.builtinTool.app.workspace.set',
  diagnose_issue: 'chat.builtinTool.app.diagnose.issue',
  ssh_list_connections: 'ssh.listConnections',
  ssh_execute: 'ssh.command.run',
  ssh_list_files: 'ssh.files.list',
  ssh_read_file: 'ssh.files.read',
  ssh_write_file: 'ssh.files.write',
  ssh_download_file: 'ssh.files.download',
  ssh_upload_file: 'ssh.files.upload',
  desktop_list_devices: 'desktopDispatch.tool.listDevices',
  desktop_list_agents: 'desktopDispatch.tool.listAgents',
  desktop_list_workspaces: 'desktopDispatch.tool.listWorkspaces',
  desktop_dispatch_task: 'desktopDispatch.tool.dispatchTask',
  desktop_read_session: 'desktopDispatch.tool.readSession',
  inspect_office_file: 'chat.builtinTool.office.inspect',
  read_office_content: 'chat.builtinTool.office.read',
  edit_document: 'chat.builtinTool.office.editDocument',
  edit_workbook: 'chat.builtinTool.office.editWorkbook',
  edit_presentation: 'chat.builtinTool.office.editPresentation',
  create_document: 'chat.builtinTool.office.document',
  create_workbook: 'chat.builtinTool.office.workbook',
  create_presentation: 'chat.builtinTool.office.presentation',
  run_office_script: 'chat.builtinTool.office.script',
  list_workspace: 'workspace.list',
  find_workspace_files: 'workspace.find',
  create_workspace_folder: 'library.folders.create',
  library_search_files: 'library.search',
  library_read_file: 'library.read',
  library_authorize_file: 'chat.builtinTool.library.authorize',
  library_list_folders: 'chat.builtinTool.library.findFolders',
  library_create_folder: 'library.folders.create',
  library_move_item: 'chat.builtinTool.library.move',
  library_rename_item: 'chat.builtinTool.library.rename',
  library_trash_item: 'chat.builtinTool.library.trash',
  library_list_trash: 'chat.builtinTool.library.listTrash',
  library_restore_item: 'chat.builtinTool.library.restore',
  create_skill: 'skills.create.name',
  adapt_skill: 'skills.adaptation.title',
  find_skills: 'skills.find.name',
  install_skill: 'skills.candidate.install',
  list_local_skills: 'skills.activity.list',
  list_installed_skills: 'skills.activity.list',
  load_skill: 'skills.activity.load',
  list_skill_files: 'skills.activity.listFiles',
  read_skill_file: 'chat.builtinTool.file.read',
  agent_set_avatar: 'chat.agentTool.update',
  agent_list_mcp_servers: 'chat.agentTool.get',
  agent_set_mcp_binding: 'chat.agentTool.update',
  agent_create: 'chat.agentTool.create',
  agent_update: 'chat.agentTool.update',
  agent_get: 'chat.agentTool.get',
  agent_list: 'chat.agentTool.list',
  mcp_list_servers: 'chat.builtinTool.mcp.list',
  mcp_get_server: 'chat.builtinTool.mcp.get',
  mcp_create_server: 'chat.builtinTool.mcp.create',
  mcp_update_server: 'chat.builtinTool.mcp.update',
  ask_user_question: 'chat.question.title',
  calendar_create_event: 'chat.builtinTool.calendar.createEvent',
  calendar_delete_event: 'chat.builtinTool.calendar.deleteEvent',
  calendar_list_collections: 'chat.builtinTool.calendar.listCalendars',
  calendar_list_events: 'chat.builtinTool.calendar.listEvents',
  calendar_update_event: 'chat.builtinTool.calendar.updateEvent',
  reminder_create_item: 'chat.builtinTool.reminders.create',
  reminder_delete_item: 'chat.builtinTool.reminders.delete',
  reminder_list_collections: 'chat.builtinTool.reminders.listLists',
  reminder_list_items: 'chat.builtinTool.reminders.list',
  reminder_update_item: 'chat.builtinTool.reminders.update',
  location_get_current: 'chat.builtinTool.location.current',
  health_list_data_types: 'chat.builtinTool.health.listDataTypes',
  health_query_data: 'chat.builtinTool.health.queryData',
  health_get_record: 'chat.builtinTool.health.getRecord',
  health_get_summary: 'chat.builtinTool.health.summary',
  health_list_workouts: 'chat.builtinTool.health.listWorkouts',
  edit_file: 'chat.builtinTool.file.edit',
  read_file: 'chat.builtinTool.file.read',
  search_file_content: 'chat.builtinTool.file.searchContent',
  scan_text: 'chat.builtinTool.file.scanText',
  read_archive: 'chat.builtinTool.file.readArchive',
  extract_archive: 'chat.builtinTool.file.extractArchive',
  query_data: 'chat.builtinTool.file.queryData',
  diff_files: 'chat.builtinTool.file.diffFiles',
  compare_documents: 'chat.builtinTool.file.compareDocuments',
  compare_workbooks: 'chat.builtinTool.file.compareWorkbooks',
  file_history: 'chat.builtinTool.file.fileHistory',
  restore_version: 'chat.builtinTool.file.restoreVersion',
  process_pdf: 'chat.builtinTool.file.processPdf',
  read_pdf_page: 'chat.builtinTool.file.readPdfPage',
  process_image: 'chat.builtinTool.file.processImage',
  process_media: 'chat.builtinTool.file.processMedia',
  write_file: 'chat.builtinTool.file.write',
  mini_app_pack: 'miniApps.tool.pack',
  mini_app_read: 'miniApps.tool.read',
  transcribe_audio: 'chat.builtinTool.media.transcribeAudio',
  browser_open: 'browser.open',
  browser_use: 'browser.use',
  browser_capture: 'browser.capture',
  download_file: 'chat.builtinTool.file.download',
  generate_image: 'chat.builtinTool.media.generateImage',
  web_search: 'chat.builtinTool.web.search',
  web_fetch: 'chat.builtinTool.web.fetch',
  http_request: 'chat.builtinTool.http.request',
  run_js: 'chat.builtinTool.code.runJs',
  // Pi's Code Mode executes the JavaScript capability.
  codemode: 'chat.builtinTool.code.runJs',
} as const satisfies Record<BuiltInToolTitleName, string>;

export function isBuiltInToolTitleName(name: string): name is BuiltInToolTitleName {
  return Object.hasOwn(BUILT_IN_TOOL_TITLE_KEYS, name);
}

export function getBuiltInToolTitleKey(name: string) {
  return isBuiltInToolTitleName(name) ? BUILT_IN_TOOL_TITLE_KEYS[name] : undefined;
}
