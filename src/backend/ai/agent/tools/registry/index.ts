import type { AiUsageAttributionResolver } from '@/backend/ai/AiService';
import { fileContent } from '@/backend/services/file';
import type { DocumentParserMode } from '@/shared/contracts/fileAttachment';
import type { VoiceEngineId } from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { BuiltInToolCapabilityId } from '@/shared/data/builtInTools/catalog';
import {
  GENERATE_IMAGE_TOOL_NAME,
  WEB_FETCH_TOOL_NAME,
  WEB_SEARCH_TOOL_NAME,
} from '@/shared/data/builtInTools/names';
import type { DesktopDispatchSessionRef } from '@/shared/data/types/desktopDispatchTool';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { managedFileResolver, type TurnToolResources } from '../../resources/managedFileResolver';
import type { RuntimeTool } from '../../runtime';
import { createAgentConfigurationTools } from '../agent/configuration';
import { createAgentManagementTools } from '../agent/management';
import {
  type ApplicationContext,
  createHistoryTools,
  createSessionTools,
  createModelTools,
  createSettingsTools,
  createUsageTools,
  createWorkspaceTools,
  createDiagnosticTools,
  createConnectionTools,
} from '../application';
import { type AskUserQuestion, createAskUserQuestionTool } from '../askUserQuestion';
import { createBrowserTools } from '../browser';
import {
  createDesktopDispatchTools,
  DESKTOP_DISPATCH_LAST_TARGET_KEY,
  isDispatchDevice,
} from '../desktopDispatch';
import {
  createCalendarTools,
  createHealthTools,
  createLocationTools,
  createReminderTools,
  type DeviceToolDependencies,
} from '../device';
import { createDataTools } from '../file/data';
import { createEditFileTool } from '../file/edit';
import { createFileLibraryTools, createSearchFileContentTool } from '../file/library';
import { createFileLibraryManagementTools } from '../file/manage';
import { createMediaTools } from '../file/media';
import { createPdfTools } from '../file/pdf';
import { createFileRangeTools } from '../file/ranges';
import { type createReadFileContentReader, createReadFileTool } from '../file/read';
import { createVersionTools } from '../file/versions';
import { createWriteFileTool } from '../file/write';
import { createFilePartHandler } from '../file/writeParts';
import { createHttpRequestTool } from '../httpRequest';
import { createMcpManagementTools } from '../mcpManagement';
import { createMiniAppPackTool, createMiniAppReadTool } from '../miniApp';
import { createOfficeTools } from '../office';
import { officeFiles } from '../office/files';
import { createGenerateImageTool } from '../painting';
import { createRunJsTool } from '../runJs';
import { createSkillInventoryTool } from '../skill/skillInventoryTool';
import type {
  BuiltInToolScope,
  SystemCapabilityServices,
  SystemCapabilitySourceDependencies,
} from '../source';
import { createSshFileTools } from '../ssh/files';
import { createSshListConnectionsTool, createSshTool } from '../ssh/terminal';
import { createTranscribeAudioTool } from '../transcribeAudio';
import { createDownloadFileTool, createWebTools } from '../web';
import { createWorkspaceTool } from '../workspace';
import type { WorkspaceFileAccess } from '../workspaceFileAccess';

const logger = loggerService.withContext('BuiltInToolRegistry');

export type BuiltInToolFactoryContext = {
  readonly application?: ApplicationContext;
  readonly services: SystemCapabilityServices;
  readonly deps: SystemCapabilitySourceDependencies;
  readonly scope: BuiltInToolScope;
  readonly resources: TurnToolResources;
  readonly documentParserMode: DocumentParserMode;
  readonly resolveUsageAttribution: AiUsageAttributionResolver | undefined;
  readonly agentId: string | undefined;
  readonly askUser: AskUserQuestion;
  readonly fileAccess: WorkspaceFileAccess;
  readonly workspaceTargets?: ReadonlyMap<string, RuntimeTool>;
  readonly workspaceFolder: FileFolder | null;
  readonly acceptsImages: boolean;
  readonly transcriptionEngine: VoiceEngineId | null;
  readonly readContent: ReturnType<typeof createReadFileContentReader>;
  readonly deviceDeps: DeviceToolDependencies;
  readonly sessionId: string | undefined;
  readonly delegated: boolean;
  readonly dispatchedDesktopSessions: readonly DesktopDispatchSessionRef[];
};

export type BuiltInToolFamilyFactory = {
  readonly id: string;
  readonly capabilities: readonly BuiltInToolCapabilityId[];
  readonly delegated?: boolean;
  create(ctx: BuiltInToolFactoryContext): Promise<readonly RuntimeTool[]> | readonly RuntimeTool[];
};

/**
 * Instantiated once per turn in declared order: device families build as groups,
 * `generate_image` bakes the resolved drawing model into its schema, and
 * non-delegated families are skipped before touching their backends.
 */
export const BUILT_IN_TOOL_FAMILIES: readonly BuiltInToolFamilyFactory[] = [
  {
    id: 'askUserQuestion',
    capabilities: ['ask_user_question'],
    create: (ctx) => [createAskUserQuestionTool(ctx.askUser)],
  },
  {
    id: 'agentConfiguration',
    capabilities: ['agent_set_avatar', 'agent_list_mcp_servers', 'agent_set_mcp_binding'],
    create: (ctx) =>
      ctx.deps.agentConfiguration
        ? createAgentConfigurationTools(
            ctx.deps.agentConfiguration,
            ctx.fileAccess,
            ctx.deps.agents,
            ctx.agentId,
          )
        : [],
  },
  {
    id: 'agentManagement',
    capabilities: ['agent_create', 'agent_get', 'agent_list', 'agent_update'],
    create: (ctx) => createAgentManagementTools(ctx.deps.agents, ctx.agentId),
  },
  {
    id: 'skillInventory',
    capabilities: ['list_installed_skills'],
    create: (ctx) => [createSkillInventoryTool(ctx.deps.skillLibrary, ctx.agentId)],
  },
  {
    id: 'workspaceRuntime',
    capabilities: ['run_workspace'],
    delegated: false,
    async create({ fileAccess, services, workspaceFolder, agentId, resources, workspaceTargets }) {
      const projects = services.projects;
      if (!projects) return [];
      if (fileAccess.folderId ? !workspaceFolder : !projects.sharedLinux?.()) return [];
      try {
        if (!(await projects.available(new AbortController().signal))) return [];
      } catch {
        logger.warn('Could not read the local workspace environment');
        return [];
      }
      return [
        createWorkspaceTool(
          projects,
          fileAccess,
          agentId,
          workspaceFolder?.name,
          resources.inputFiles,
          workspaceTargets,
          services.github,
        ),
      ];
    },
  },
  {
    id: 'editFile',
    capabilities: ['edit_file'],
    create: (ctx) => [
      createEditFileTool(
        {
          createTextEntry: fileContent.createTextEntry,
          readAsBytes: managedFileResolver.readAsBytes,
          resolveAvailable: managedFileResolver.resolveAvailable,
          rewriteTextEntry: fileContent.rewriteTextEntry,
        },
        ctx.resources,
        ctx.fileAccess,
      ),
    ],
  },
  {
    id: 'readFile',
    capabilities: ['read_file'],
    create: (ctx) => [
      createReadFileTool(
        managedFileResolver,
        ctx.resources,
        ctx.documentParserMode,
        ctx.fileAccess,
        ctx.acceptsImages,
        ctx.readContent,
      ),
    ],
  },
  {
    id: 'searchFileContent',
    capabilities: ['search_file_content'],
    create: (ctx) => [
      createSearchFileContentTool(ctx.fileAccess, managedFileResolver, ctx.readContent),
    ],
  },
  {
    id: 'fileRangeTools',
    capabilities: ['scan_text', 'read_archive', 'extract_archive'],
    create: (ctx) => createFileRangeTools(ctx.fileAccess),
  },
  {
    id: 'dataTools',
    capabilities: ['query_data'],
    create: (ctx) => createDataTools(ctx.fileAccess),
  },
  {
    id: 'versionTools',
    capabilities: [
      'diff_files',
      'compare_documents',
      'compare_workbooks',
      'file_history',
      'restore_version',
    ],
    create: (ctx) => createVersionTools(ctx.fileAccess),
  },
  {
    id: 'pdfTools',
    capabilities: ['process_pdf', 'read_pdf_page'],
    create: (ctx) => createPdfTools(ctx.fileAccess),
  },
  {
    id: 'mediaTools',
    capabilities: ['process_image', 'process_media'],
    create: (ctx) => createMediaTools(ctx.fileAccess),
  },
  {
    id: 'writeFile',
    capabilities: ['write_file'],
    create: (ctx) => {
      const { resolveUsageAttribution, sessionId } = ctx;
      return [
        createWriteFileTool(
          fileContent,
          ctx.fileAccess,
          sessionId && resolveUsageAttribution
            ? createFilePartHandler(() => {
                const message = resolveUsageAttribution().messageRef;
                return message?.kind === 'agent-session'
                  ? {
                      sessionId,
                      messageId: message.id,
                      workspaceFolderId: ctx.fileAccess.folderId,
                    }
                  : undefined;
              })
            : undefined,
        ),
      ];
    },
  },
  {
    id: 'miniApp',
    capabilities: ['mini_app_pack', 'mini_app_read'],
    create: (ctx) => [
      createMiniAppPackTool(undefined, ctx.fileAccess.folderId, undefined, {
        access: ctx.fileAccess,
        resolver: managedFileResolver,
      }),
      createMiniAppReadTool(),
    ],
  },
  {
    id: 'transcribeAudio',
    capabilities: ['transcribe_audio'],
    create: (ctx) =>
      ctx.transcriptionEngine && ctx.deps.voice
        ? [createTranscribeAudioTool(ctx.deps.voice, ctx.fileAccess, ctx.transcriptionEngine)]
        : [],
  },
  {
    id: 'fileLibrary',
    capabilities: [
      'list_workspace',
      'find_workspace_files',
      'create_workspace_folder',
      'library_search_files',
      'library_read_file',
      'library_authorize_file',
    ],
    create: (ctx) =>
      createFileLibraryTools(
        ctx.fileAccess,
        managedFileResolver,
        ctx.documentParserMode,
        ctx.workspaceFolder,
        ctx.acceptsImages,
        ctx.readContent,
      ),
  },
  {
    id: 'fileLibraryManagement',
    capabilities: [
      'library_list_folders',
      'library_create_folder',
      'library_move_item',
      'library_rename_item',
      'library_trash_item',
      'library_list_trash',
      'library_restore_item',
    ],
    create: (ctx) => createFileLibraryManagementTools(ctx.fileAccess.library, ctx.deps.trash),
  },
  {
    id: 'office',
    capabilities: [
      'inspect_office_file',
      'read_office_content',
      'edit_document',
      'edit_workbook',
      'edit_presentation',
      'create_document',
      'create_workbook',
      'create_presentation',
      'run_office_script',
    ],
    // Office jobs read and write their files natively, which older clients cannot do.
    create: (ctx) =>
      ctx.deps.jsSandbox?.files
        ? createOfficeTools(ctx.deps.jsSandbox, officeFiles, ctx.fileAccess)
        : [],
  },
  {
    id: 'runJs',
    capabilities: ['run_js'],
    // Code Mode is the capability's only executor, so it needs the interactive bridge.
    create: (ctx) => (ctx.deps.jsSandbox?.startBridge ? [createRunJsTool()] : []),
  },
  {
    id: 'calendar',
    capabilities: [
      'calendar_list_collections',
      'calendar_list_events',
      'calendar_create_event',
      'calendar_update_event',
      'calendar_delete_event',
    ],
    create: (ctx) => createCalendarTools(ctx.deviceDeps),
  },
  {
    id: 'reminders',
    capabilities: [
      'reminder_list_collections',
      'reminder_list_items',
      'reminder_create_item',
      'reminder_update_item',
      'reminder_delete_item',
    ],
    create: (ctx) => createReminderTools(ctx.deviceDeps),
  },
  {
    id: 'health',
    capabilities: [
      'health_get_summary',
      'health_list_workouts',
      'health_list_data_types',
      'health_query_data',
      'health_get_record',
    ],
    create: (ctx) => createHealthTools(ctx.deviceDeps),
  },
  {
    id: 'location',
    capabilities: ['location_get_current'],
    create: (ctx) => createLocationTools(ctx.deviceDeps),
  },
  {
    id: 'web',
    capabilities: [WEB_SEARCH_TOOL_NAME, WEB_FETCH_TOOL_NAME],
    create: (ctx) =>
      createWebTools({
        webSearch: ctx.deps.webSearch,
        serviceIdentities: ctx.scope.serviceIdentities,
      }),
  },
  {
    id: 'httpRequest',
    capabilities: ['http_request'],
    create: () => [createHttpRequestTool()],
  },
  {
    id: 'downloadFile',
    capabilities: ['download_file'],
    create: (ctx) => [createDownloadFileTool(ctx.fileAccess.folderId)],
  },
  {
    id: 'generateImage',
    capabilities: [GENERATE_IMAGE_TOOL_NAME],
    create: (ctx) => [
      createGenerateImageTool(
        {
          ...ctx.deps.painting,
          files: {
            ...ctx.deps.painting.files,
            createInternalEntry: (input) =>
              ctx.deps.painting.files.createInternalEntry({
                ...input,
                folderId: ctx.fileAccess.folderId,
              }),
          },
        },
        ctx.scope.paintingModel,
        ctx.resources,
        ctx.resolveUsageAttribution,
      ),
    ],
  },
  {
    id: 'mcpManagement',
    capabilities: ['mcp_list_servers', 'mcp_get_server', 'mcp_create_server', 'mcp_update_server'],
    delegated: false,
    create: (ctx) =>
      ctx.services.mcpManagement ? createMcpManagementTools(ctx.services.mcpManagement) : [],
  },
  {
    id: 'desktopDispatch',
    capabilities: [
      'desktop_list_devices',
      'desktop_list_agents',
      'desktop_list_workspaces',
      'desktop_dispatch_task',
      'desktop_read_session',
    ],
    delegated: false,
    create: async (ctx) => {
      if (!ctx.deps.desktopDispatch || !ctx.sessionId) return [];
      const devices = await ctx.deps.desktopDispatch.connections
        .list()
        .then(({ items }) => items.filter(isDispatchDevice))
        .catch((error: unknown) => {
          logger.warn(
            'Desktop connection lookup failed; omitting desktop delegation',
            error as Error,
          );
          return [];
        });
      if (!devices.length) return [];
      const lastTarget = await Promise.resolve(
        ctx.deps.desktopDispatch.preference.get(DESKTOP_DISPATCH_LAST_TARGET_KEY),
      ).catch(() => null);
      return createDesktopDispatchTools(
        ctx.deps.desktopDispatch,
        ctx.fileAccess,
        managedFileResolver,
        ctx.dispatchedDesktopSessions,
        {
          devices,
          availableFiles: ctx.resources.availableFiles,
          lastTarget,
          localSessionId: ctx.sessionId,
        },
      );
    },
  },
  {
    id: 'browser',
    capabilities: ['browser_open', 'browser_use', 'browser_capture'],
    delegated: false,
    create: ({ sessionId, services, acceptsImages }) =>
      sessionId && services.browser?.isAvailable()
        ? createBrowserTools(services.browser, sessionId, acceptsImages)
        : [],
  },
  {
    id: 'ssh',
    capabilities: [
      'ssh_list_connections',
      'ssh_execute',
      'ssh_list_files',
      'ssh_read_file',
      'ssh_write_file',
      'ssh_download_file',
      'ssh_upload_file',
    ],
    delegated: false,
    create: async (ctx) => {
      if (!ctx.sessionId || !ctx.services.ssh?.isAvailable()) return [];
      const listConnections = createSshListConnectionsTool(ctx.services.ssh, ctx.sessionId);
      const target = await ctx.services.ssh.resolveAgentTarget(ctx.sessionId);
      if (
        !target ||
        (!target.profile.aiPermissions.read && !target.profile.aiPermissions.writeAndExecute)
      ) {
        return [listConnections];
      }
      return [
        listConnections,
        createSshTool(ctx.services.ssh, ctx.sessionId, target),
        ...createSshFileTools(ctx.services.ssh, ctx.sessionId, target, ctx.fileAccess),
      ];
    },
  },
  {
    id: 'appHistory',
    capabilities: ['history_search', 'history_read'],
    delegated: false,
    create: ({ application }) => (application ? createHistoryTools(application) : []),
  },
  {
    id: 'appSession',
    capabilities: [
      'session_list',
      'session_rename',
      'session_set_model',
      'session_trash',
      'session_restore',
    ],
    delegated: false,
    create: ({ application }) => (application ? createSessionTools(application) : []),
  },
  {
    id: 'appModel',
    capabilities: ['model_list', 'provider_list'],
    delegated: false,
    create: ({ application }) => (application ? createModelTools(application) : []),
  },
  {
    id: 'appSettings',
    capabilities: ['settings_get', 'settings_update'],
    delegated: false,
    create: ({ application }) => (application ? createSettingsTools(application) : []),
  },
  {
    id: 'appUsage',
    capabilities: ['usage_summary'],
    delegated: false,
    create: ({ application }) => (application ? createUsageTools(application) : []),
  },
  {
    id: 'appWorkspace',
    capabilities: ['workspace_get', 'workspace_set'],
    delegated: false,
    create: ({ application }) => (application ? createWorkspaceTools(application) : []),
  },
  {
    id: 'appDiagnostic',
    capabilities: ['diagnose_issue'],
    delegated: false,
    create: ({ application }) => (application ? createDiagnosticTools(application) : []),
  },
  {
    id: 'appConnection',
    capabilities: ['service_connect'],
    delegated: false,
    create: ({ application }) => (application ? createConnectionTools(application) : []),
  },
];

export async function collectRegisteredBuiltInTools(
  ctx: BuiltInToolFactoryContext,
  families: readonly BuiltInToolFamilyFactory[] = BUILT_IN_TOOL_FAMILIES,
): Promise<Map<BuiltInToolCapabilityId, RuntimeTool>> {
  const catalog = new Map<BuiltInToolCapabilityId, RuntimeTool>();
  for (const family of families) {
    if (family.delegated === false && ctx.delegated) continue;
    const declared = new Set<string>(family.capabilities);
    const tools = await family.create(ctx);
    for (const tool of tools) {
      if (tool.ref.source !== 'builtin') continue;
      if (!declared.has(tool.ref.capabilityId)) {
        throw new Error(
          `Built-in tool family "${family.id}" emitted undeclared capability "${tool.ref.capabilityId}".`,
        );
      }
      const capabilityId = tool.ref.capabilityId as BuiltInToolCapabilityId;
      if (catalog.has(capabilityId)) {
        throw new Error(`Duplicate built-in tool capability "${capabilityId}".`);
      }
      catalog.set(capabilityId, tool);
    }
  }
  return catalog;
}
