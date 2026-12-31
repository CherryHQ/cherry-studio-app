import { estimateTokenCount } from 'tokenx';

import type { PreferenceService } from '@/backend/data/preference';
import { fileLibraryService } from '@/backend/data/services/fileLibrary';
import { fileContent } from '@/backend/services/file';
import type { JsSandbox } from '@/backend/services/jsSandbox';
import { WebSearchService } from '@/backend/services/webSearch';
import type { DocumentParserMode } from '@/shared/contracts/fileAttachment';
import {
  HEALTH_PERMISSION_SCOPES,
  type DevicePermissionScope,
  type SystemPermissionState,
} from '@/shared/contracts/permissions';
import { DataApiError, ErrorCode } from '@/shared/data/api/errors';
import {
  BUILT_IN_TOOL_DESCRIPTORS,
  builtInToolsWithPromptRole,
} from '@/shared/data/builtInTools/catalog';
import {
  PreferenceDefaults,
  type PreferenceKeyType,
  type PreferenceSchema,
} from '@/shared/data/preference';
import { FileEntrySchema } from '@/shared/data/types/file';
import { createUniqueModelId } from '@/shared/data/types/model';
import type { SshTarget } from '@/shared/data/types/ssh';

import { prepareAgentPrompt } from '../../host/agentSystemPrompt';
import { selectTurnTools } from '../../host/turnToolPolicy';
import type { TurnToolResources } from '../../resources/managedFileResolver';
import { managedFileResolver } from '../../resources/managedFileResolver';
import type { RuntimeModel, RuntimeTool } from '../../runtime';
import type { AskUserQuestion } from '../askUserQuestion';
import type { ConfiguredPaintingModel } from '../painting';
import { assertPortableToolSchema } from '../runtimeToolSchema';
import {
  createSystemCapabilitySource,
  type SystemCapabilityServices,
  type SystemCapabilitySourceDependencies,
} from '../source';
import { createLoadWorkflowTool, getFileWorkflow, getOpenUIWorkflow } from '../workflow';

jest.mock('@/backend/services/file/media', () => ({
  canRenderMedia: true,
  canDecodeMedia: () => true,
}));
jest.mock('@/backend/services/file/pdf', () => ({ canProcessPdf: true }));

// Catalog scenarios supply their own permission reader. Native authorization is
// covered at the DevicePermissions boundary, outside this catalog test.
jest.mock('@/backend/services/permissions', () => ({
  devicePermissions: { getStatuses: jest.fn(), request: jest.fn() },
}));

const MODEL: RuntimeModel = { providerId: 'openai', modelId: 'gpt-test' };
const noAskUser: AskUserQuestion = async () => {
  throw new Error('This scenario asks no questions.');
};
const TURN_RESOURCES: TurnToolResources = {
  availableFiles: new Map(),
  draftFileEntryIds: new Set<string>(),
  fileEntryIds: new Set<string>(),
  grantFile: () => undefined,
};

describe('createSystemCapabilitySource', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('gates desktop delegation on local paired Agent grants without dialing', async () => {
    const open = jest.fn();
    const list = jest.fn<
      ReturnType<NonNullable<SystemCapabilityServices['desktopDispatch']>['connections']['list']>,
      []
    >();
    const device = {
      id: 'pc',
      name: 'Work',
      defaultName: 'Desktop',
      alias: 'Work',
      configuredEndpoints: [],
      lastFetchedAt: null,
    };
    const options: Parameters<typeof resolve>[1] = {
      sessionId: 'conversation',
      desktopDispatch: {
        connections: { list, getById: jest.fn() },
        remoteAgent: { open },
        preference: { get: jest.fn(), set: jest.fn() },
        createTextArtifact: jest.fn(),
      },
    };
    list.mockResolvedValueOnce({
      items: [
        { ...device, status: 'paired', capabilities: ['configuration'] },
        { ...device, status: 'needs-repair', capabilities: ['agent'] },
      ],
      total: 2,
    });
    expect(
      (await resolve({}, options)).filter(({ providerName }) =>
        providerName.startsWith('desktop_'),
      ),
    ).toEqual([]);

    list.mockResolvedValueOnce({
      items: [{ ...device, status: 'paired', capabilities: ['agent'] }],
      total: 1,
    });
    const desktop = (await resolve({}, options)).filter(({ providerName }) =>
      providerName.startsWith('desktop_'),
    );
    expect(
      desktop.map(({ providerName, approval, effect, deferred }) => [
        providerName,
        approval,
        effect,
        deferred,
      ]),
    ).toEqual([
      ['desktop_list_devices', 'auto', 'read', true],
      ['desktop_list_agents', 'auto', 'read', true],
      ['desktop_list_workspaces', 'auto', 'read', true],
      ['desktop_dispatch_task', 'ask', 'write', true],
      ['desktop_read_session', 'auto', 'read', true],
    ]);
    expect(
      desktop.find(({ providerName }) => providerName === 'desktop_dispatch_task')
        ?.autoApprovalEligible,
    ).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  test.each([null, 'sensevoice', 'deepseek'] as const)(
    'offers the available transcription engine: %s',
    async (engine) => {
      const tools = await resolve({
        voice: { getReadyTranscriptionEngine: async () => engine, transcribeAudio: jest.fn() },
      });
      const tool = tools.find(({ providerName }) => providerName === 'transcribe_audio');
      if (engine) {
        expect(tool).toMatchObject({
          executionSettingsKey: engine,
          approval: 'auto',
          deferred: true,
        });
        expect(tool?.description).toContain(
          engine === 'deepseek' ? 'sent to DeepSeek' : 'on-device',
        );
      } else expect(tool).toBeUndefined();
    },
  );

  test('offers the always-available catalog when nothing is granted or configured', async () => {
    const tools = await resolve({ deviceAccess: {}, paintingModel: null });

    // Personal device data requires permission; the public HealthKit type catalog does not.
    expect(capabilityIds(tools)).toEqual([
      'agent_create',
      'agent_get',
      'agent_list',
      'agent_update',
      'list_installed_skills',
      'ask_user_question',
      'health_list_data_types',
      'http_request',
      'download_file',
      'edit_file',
      'library_search_files',
      'library_read_file',
      'library_authorize_file',
      'library_list_folders',
      'library_create_folder',
      'library_move_item',
      'library_rename_item',
      'library_trash_item',
      'library_list_trash',
      'library_restore_item',
      'read_file',
      'search_file_content',
      'scan_text',
      'read_archive',
      'extract_archive',
      'query_data',
      'diff_files',
      'compare_documents',
      'compare_workbooks',
      'file_history',
      'restore_version',
      'process_pdf',
      'read_pdf_page',
      'process_image',
      'process_media',
      'write_file',
      'mini_app_pack',
      'mini_app_read',
    ]);
    expect(tools.find((tool) => tool.providerName === 'http_request')).toMatchObject({
      approval: 'ask',
      autoApprovalEligible: true,
      deferred: true,
    });
    expect(tools.find((tool) => tool.providerName === 'download_file')).toMatchObject({
      approval: 'auto',
      autoApprovalEligible: true,
      effect: 'write',
      deferred: true,
    });
  });

  test('offers MCP configuration only with the shared mutation owner and preserves read/write policy', async () => {
    const mcpManagement: NonNullable<SystemCapabilityServices['mcpManagement']> = {
      servers: { list: jest.fn(), getById: jest.fn() },
      mutations: { createServer: jest.fn(), updateServer: jest.fn() },
    };
    const tools = await resolve({}, { mcpManagement });
    for (const name of ['mcp_list_servers', 'mcp_get_server'])
      expect(tools.find((tool) => tool.providerName === name)).toMatchObject({
        approval: 'auto',
        effect: 'read',
        deferred: true,
      });
    for (const name of ['mcp_create_server', 'mcp_update_server'])
      expect(tools.find((tool) => tool.providerName === name)).toMatchObject({
        approval: 'ask',
        autoApprovalEligible: false,
        effect: 'write',
        deferred: true,
      });
  });

  test('exposes only the SSH tools enabled on the selected connection, without approvals', async () => {
    let target: SshTarget | null = null;
    const ssh: NonNullable<SystemCapabilityServices['ssh']> = {
      isAvailable: () => true,
      listAgentConnections: async () => [],
      resolveAgentTarget: async () => target,
      executeForAgent: jest.fn(),
      filesForAgent: jest.fn(),
      downloadForAgent: jest.fn(),
      uploadForAgent: jest.fn(),
    };
    const options = { ssh, sessionId: 'conversation' };
    const unboundTools = (await resolve({}, options)).filter((tool) =>
      tool.providerName.startsWith('ssh_'),
    );
    expect(unboundTools).toMatchObject([
      { providerName: 'ssh_list_connections', approval: 'auto', effect: 'read', deferred: true },
    ]);
    target = {
      selectionId: 'selection',
      profile: {
        id: 'connection',
        revision: 'revision',
        name: 'Router',
        host: 'router.local',
        port: 22,
        username: 'admin',
        authMethod: 'password',
        fingerprint: 'SHA256:key',
        isEnabled: true,
        remoteDirectory: '/srv/project',
        aiPermissions: { read: true, writeAndExecute: false },
      },
    };
    for (const read of [false, true]) {
      for (const writeAndExecute of [false, true]) {
        target = {
          ...target,
          profile: { ...target.profile, aiPermissions: { read, writeAndExecute } },
        };
        const tools = (await resolve({}, options)).filter(
          (tool) =>
            tool.providerName.startsWith('ssh_') && tool.providerName !== 'ssh_list_connections',
        );
        expect(tools.map((tool) => tool.providerName)).toEqual([
          ...(read || writeAndExecute ? ['ssh_execute'] : []),
          ...(read ? ['ssh_list_files', 'ssh_read_file'] : []),
          ...(writeAndExecute ? ['ssh_write_file', 'ssh_download_file', 'ssh_upload_file'] : []),
        ]);
        for (const tool of tools) {
          expect(tool).toMatchObject({
            approval: 'auto',
            executionSettingsKey: target.selectionId,
            autoApprovalEligible: false,
          });
          expect(Boolean(tool.deferred)).toBe(tool.providerName !== 'ssh_execute');
          expect(tool.requiresApproval).toBeUndefined();
        }
      }
    }
    expect(capabilityIds(await resolve({}, { ssh }))).not.toContain('ssh_execute');
  });

  test('offers Agent avatar and MCP binding workflows through the configured application owners', async () => {
    const agentConfiguration: NonNullable<SystemCapabilityServices['agentConfiguration']> = {
      avatars: { setAvatar: jest.fn() },
      files: { resolve: jest.fn() },
      bindings: { list: jest.fn(), upsert: jest.fn(), delete: jest.fn() },
      servers: { list: jest.fn(), getById: jest.fn() },
    };
    const tools = await resolve({}, { agentConfiguration });
    expect(tools.find((tool) => tool.providerName === 'agent_list_mcp_servers')).toMatchObject({
      approval: 'auto',
      effect: 'read',
      deferred: true,
    });
    expect(tools.find((tool) => tool.providerName === 'agent_set_avatar')).toMatchObject({
      approval: 'ask',
      autoApprovalEligible: true,
      effect: 'write',
      deferred: true,
    });
    expect(tools.find((tool) => tool.providerName === 'agent_set_mcp_binding')).toMatchObject({
      approval: 'ask',
      autoApprovalEligible: false,
      effect: 'write',
      deferred: true,
    });
  });

  test('budgets the file discovery hints without sending processing schemas or examples', async () => {
    const ids = builtInToolsWithPromptRole('fileWorkflow');
    const tools = (await resolve({})).filter((tool) => ids.has(tool.providerName));
    expect(new Set(tools.map((tool) => tool.providerName))).toEqual(ids);
    expect(tools.every((tool) => tool.deferred)).toBe(true);
    const file = getFileWorkflow();
    const loader = createLoadWorkflowTool([getOpenUIWorkflow(), file]);
    const { instructions } = prepareAgentPrompt({
      agentInstructions: '',
      appLanguage: 'en-US',
      tools: [...tools, loader],
    });
    for (const tool of tools) {
      expect(instructions).toContain(tool.providerName);
      expect(instructions).not.toContain(tool.description);
      expect(file.resume?.whenOffered).toContain(tool.providerName);
    }
    expect(instructions).not.toContain('## File workflows');
    const names = tools.map((tool) => tool.providerName).join(' ');
    expect(instructions).toContain(names);
    // Stable local estimate, independent of the selected provider's tokenizer.
    expect(estimateTokenCount(names + ' ' + loader.description)).toBeLessThanOrEqual(125);
    expect(estimateTokenCount(file.instructions.text)).toBeLessThanOrEqual(900);
    expect(estimateTokenCount(file.resume!.text)).toBeLessThanOrEqual(500);
  });

  test('defers core file and MiniApp tools without file context and exposes core file tools with workspace or attachments', async () => {
    const pureChat = await resolve({});
    const coreFiles = ['read_file', 'search_file_content', 'write_file', 'edit_file'];
    const libraryReads = ['library_search_files', 'library_read_file'];
    const management = {
      library_list_folders: 'auto',
      library_create_folder: 'ask',
      library_move_item: 'ask',
      library_rename_item: 'ask',
      library_trash_item: 'ask',
      library_list_trash: 'auto',
      library_restore_item: 'ask',
    };
    for (const name of [...coreFiles, ...libraryReads]) {
      const tool = pureChat.find((item) => item.providerName === name);
      expect(tool).toMatchObject({
        approval: 'auto',
        autoApprovalEligible: true,
        deferred: true,
      });
      if (name === 'search_file_content') expect(tool?.effect).toBe('read');
    }
    for (const name of ['mini_app_pack', 'mini_app_read']) {
      expect(pureChat.find((item) => item.providerName === name)).toMatchObject({
        deferred: true,
      });
    }
    for (const [name, approval] of Object.entries(management)) {
      expect(pureChat.find((tool) => tool.providerName === name)).toMatchObject({
        approval,
        autoApprovalEligible: true,
        deferred: true,
      });
    }
    expect(pureChat.find((tool) => tool.providerName === 'library_authorize_file')).toMatchObject({
      approval: 'ask',
      autoApprovalEligible: false,
      effect: 'read',
      deferred: true,
    });

    jest.spyOn(fileLibraryService, 'folder').mockResolvedValue(null);
    const withWorkspace = await resolve({ workspaceFolderId: 'folder-1' });
    const withAttachment = await resolve(
      {},
      {
        resources: {
          ...TURN_RESOURCES,
          fileEntryIds: new Set(['00000000-0000-7000-8000-000000000001']),
        },
      },
    );
    for (const tools of [withWorkspace, withAttachment]) {
      for (const name of coreFiles) {
        expect(Boolean(tools.find((item) => item.providerName === name)?.deferred)).toBe(false);
      }
      for (const name of [
        ...libraryReads,
        'library_authorize_file',
        'mini_app_pack',
        'mini_app_read',
      ]) {
        expect(tools.find((item) => item.providerName === name)?.deferred).toBe(true);
      }
    }
    expect(capabilityIds(pureChat)).toContain('read_file');
  });

  test.each([
    ['anydoc', true],
    ['anydoc', false],
    ['builtin', true],
    ['builtin', false],
    ['deepseek', false],
  ] as const)(
    'keeps each file reader self-contained for parser %s and image support %s',
    async (documentParserMode, acceptsImages) => {
      const tools = await resolve({}, { documentParserMode, acceptsImages });
      for (const name of ['read_file', 'library_read_file']) {
        const description = tools.find((tool) => tool.providerName === name)?.description;
        expect(description).toContain(`This turn uses the ${documentParserMode} document parser`);
        expect(description).toContain('startLine + lineCount');
        expect(description).toContain('lineTruncated');
        expect(description).toContain('offset set to nextOffset');
        expect(description).toContain('Never combine the two groups');
        expect(description).toContain('sourceTruncated');
        if (documentParserMode !== 'builtin') {
          expect(description).toContain('never line parameters');
          expect(description).toContain('Concatenate text windows');
          expect(description).toContain('continue with nextOffset until complete');
          expect(description).toContain('assets are references only');
          if (documentParserMode === 'deepseek')
            expect(description).toContain('sent to DeepSeek OCR');
        } else {
          expect(description).toContain('return built-in extracted text');
          expect(description).toContain('unsupported by this parser');
        }
        if (acceptsImages) {
          expect(description).toContain('omit paging parameters');
          expect(description).toContain('Code Mode receives image metadata only');
          expect(description).toContain('use this tool directly, outside Code Mode');
        } else {
          expect(description).toContain('OCR text from the first frame');
          expect(description).toContain('chat model receives no image pixels');
          expect(description).not.toContain('omit paging parameters');
        }
      }
      expect(
        tools.find((tool) => tool.providerName === 'library_read_file')?.inputSchema,
      ).toMatchObject({
        required: ['file_entry_id'],
        properties: {
          file_entry_id: expect.objectContaining({
            type: 'string',
            description: expect.any(String),
          }),
        },
      });
    },
  );

  test('defers occasional device and Agent management tools while questions stay direct', async () => {
    const tools = await resolve({
      deviceAccess: {
        'calendar.read': 'granted',
        'calendar.write': 'granted',
        'health.steps.read': 'granted',
        'health.workouts.read': 'granted',
        'location.read': 'granted',
      },
    });
    const deferred = (name: string) => tools.find((tool) => tool.providerName === name)?.deferred;
    for (const name of [
      'agent_create',
      'agent_get',
      'agent_list',
      'agent_update',
      'health_get_summary',
      'health_list_workouts',
      'health_list_data_types',
      'calendar_list_events',
      'location_get_current',
    ])
      expect(deferred(name)).toBe(true);
    expect(deferred('ask_user_question')).toBeUndefined();
  });

  test('names the linked folder in the workspace tools only for a workspace conversation', async () => {
    const folder = jest.spyOn(fileLibraryService, 'folder').mockResolvedValue({
      id: 'folder-1',
      parentId: null,
      name: '项目资料',
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    } as never);
    const linked = await resolve({ workspaceFolderId: 'folder-1' });
    expect(folder).toHaveBeenCalledWith('folder-1');
    expect(capabilityIds(linked)).toEqual(
      expect.arrayContaining(['list_workspace', 'find_workspace_files', 'create_workspace_folder']),
    );
    expect(linked.find((tool) => tool.providerName === 'list_workspace')?.description).toContain(
      'file-library folder "项目资料"',
    );
    for (const name of ['list_workspace', 'find_workspace_files', 'create_workspace_folder']) {
      expect(Boolean(linked.find((tool) => tool.providerName === name)?.deferred)).toBe(
        name !== 'list_workspace',
      );
    }

    folder.mockClear();
    const unlinked = await resolve({});
    expect(folder).not.toHaveBeenCalled();
    expect(capabilityIds(unlinked)).not.toContain('list_workspace');
  });

  test('only offers file paths and overwrite with a workspace, keeping root draft append', async () => {
    jest.spyOn(fileLibraryService, 'folder').mockResolvedValue(null);
    const linked = await resolve({ workspaceFolderId: 'folder-1' });
    const root = await resolve({});
    const schema = (tools: readonly RuntimeTool[], name: string) =>
      tools.find((tool) => tool.providerName === name)!.inputSchema;

    for (const name of ['read_file', 'edit_file', 'search_file_content']) {
      const field = name === 'search_file_content' ? 'file_entry_ids' : 'file_entry_id';
      expect(schema(root, name)).toMatchObject({ required: expect.arrayContaining([field]) });
      expect(schema(root, name)).not.toHaveProperty('properties.path');
      expect(schema(linked, name)).toHaveProperty('properties.path');
    }
    expect(schema(root, 'edit_file')).not.toHaveProperty('properties.base_file_entry_id');
    expect(schema(linked, 'edit_file')).toMatchObject({
      properties: { base_file_entry_id: { type: 'string' }, base_revision: { type: 'integer' } },
    });
    expect(schema(root, 'write_file')).toMatchObject({
      properties: {
        mode: { enum: ['create', 'append'] },
        base_file_entry_id: { type: 'string' },
        base_revision: { type: 'integer' },
      },
    });
    expect(schema(linked, 'write_file')).toHaveProperty('properties.mode.enum', [
      'create',
      'overwrite',
      'append',
    ]);
  });

  test('offers run_js without approval only when the client has the interactive bridge', async () => {
    expect(capabilityIds(await resolve({}))).not.toContain('run_js');
    expect(capabilityIds(await resolve({ jsSandbox: { run: jest.fn() } }))).not.toContain('run_js');

    const tools = await resolve({ jsSandbox: { run: jest.fn(), startBridge: jest.fn() } });
    expect(capabilityIds(tools)).toContain('run_js');
    expect(approvalOf(tools, 'run_js')).toBe('auto');
  });

  test('defers Office tools with the compute sandbox even without a Code Mode bridge', async () => {
    const office = [
      'create_document',
      'create_workbook',
      'create_presentation',
      'inspect_office_file',
      'read_office_content',
      'edit_document',
      'edit_workbook',
      'edit_presentation',
      'run_office_script',
    ];
    const absent = capabilityIds(await resolve({}));
    expect(absent.some((id) => office.includes(id))).toBe(false);
    // Clients whose sandbox predates native file access cannot run Office jobs.
    const older = capabilityIds(await resolve({ jsSandbox: { run: jest.fn() } }));
    expect(older.some((id) => office.includes(id))).toBe(false);
    const tools = await resolve({ jsSandbox: { run: jest.fn(), files: true } });
    for (const name of office) {
      expect(tools.find((tool) => tool.providerName === name)).toMatchObject({
        approval: 'auto',
        deferred: true,
      });
    }
    expect(capabilityIds(tools)).toContain('library_move_item');
    expect(capabilityIds(tools)).not.toContain('run_js');
  });

  test('adds a device tool once every scope it needs is grantable', async () => {
    const readOnly = await resolve({ deviceAccess: { 'calendar.read': 'granted' } });
    expect(capabilityIds(readOnly)).toEqual([
      'agent_create',
      'agent_get',
      'agent_list',
      'agent_update',
      'list_installed_skills',
      'ask_user_question',
      'calendar_list_collections',
      'calendar_list_events',
      'health_list_data_types',
      'http_request',
      'download_file',
      'edit_file',
      'library_search_files',
      'library_read_file',
      'library_authorize_file',
      'library_list_folders',
      'library_create_folder',
      'library_move_item',
      'library_rename_item',
      'library_trash_item',
      'library_list_trash',
      'library_restore_item',
      'read_file',
      'search_file_content',
      'scan_text',
      'read_archive',
      'extract_archive',
      'query_data',
      'diff_files',
      'compare_documents',
      'compare_workbooks',
      'file_history',
      'restore_version',
      'process_pdf',
      'read_pdf_page',
      'process_image',
      'process_media',
      'write_file',
      'mini_app_pack',
      'mini_app_read',
    ]);

    const writable = await resolve({
      deviceAccess: { 'calendar.read': 'granted', 'calendar.write': 'granted' },
    });
    expect(capabilityIds(writable)).toContain('calendar_create_event');
    expect(capabilityIds(writable)).toContain('calendar_delete_event');
  });

  test('offers a never-asked device tool as ask so execution can request access', async () => {
    const tools = await resolve({ deviceAccess: { 'location.read': 'undetermined' } });

    const location = tools.find((tool) => tool.providerName === 'location_get_current');
    expect(location?.approval).toBe('ask');
    // The escalated ask is a consent requirement; the Agent's global auto
    // mode must not silence the in-app card before the one-shot OS prompt.
    expect(location?.autoApprovalEligible).toBe(false);
  });

  test('omits a device tool once any scope it needs is denied', async () => {
    const tools = await resolve({
      deviceAccess: { 'calendar.read': 'granted', 'calendar.write': 'denied' },
    });

    expect(capabilityIds(tools)).toContain('calendar_list_events');
    expect(capabilityIds(tools)).not.toContain('calendar_create_event');
  });

  test('offers reminders on demand with the existing read and mutation approvals', async () => {
    const tools = await resolve({
      deviceAccess: { 'reminders.read': 'granted', 'reminders.write': 'granted' },
    });
    for (const name of ['reminder_list_collections', 'reminder_list_items']) {
      expect(tools.find((tool) => tool.providerName === name)).toMatchObject({
        deferred: true,
        approval: 'auto',
      });
    }
    for (const name of ['reminder_create_item', 'reminder_update_item', 'reminder_delete_item']) {
      expect(tools.find((tool) => tool.providerName === name)).toMatchObject({
        deferred: true,
        approval: 'ask',
      });
    }
  });

  test('reads mutations as ask and lookups as auto', async () => {
    const tools = await resolve({
      deviceAccess: { 'calendar.read': 'granted', 'calendar.write': 'granted' },
    });

    expect(approvalOf(tools, 'calendar_list_events')).toBe('auto');
    expect(approvalOf(tools, 'calendar_create_event')).toBe('ask');
  });

  test('offers health summaries with just one granted metric without enabling workouts', async () => {
    const tools = await resolve({
      deviceAccess: { 'health.steps.read': 'granted', 'health.workouts.read': 'denied' },
    });
    expect(capabilityIds(tools)).toContain('health_get_summary');
    expect(capabilityIds(tools)).not.toContain('health_list_workouts');
  });

  test('allows HealthKit read attempts after an inquiry without requiring a fictitious read grant', async () => {
    const tools = await resolve({ deviceAccess: { 'health.steps.read': 'requested' } });
    expect(capabilityIds(tools)).toContain('health_get_summary');
    expect(approvalOf(tools, 'health_get_summary')).toBe('ask');
    expect(
      tools.find((tool) => tool.providerName === 'health_get_summary')?.autoApprovalEligible,
    ).toBe(false);
  });

  test('requires consent to share workouts even after system authorization', async () => {
    const tools = await resolve({ deviceAccess: { 'health.workouts.read': 'requested' } });
    expect(approvalOf(tools, 'health_list_workouts')).toBe('ask');
    expect(
      tools.find((tool) => tool.providerName === 'health_list_workouts')?.autoApprovalEligible,
    ).toBe(false);
  });

  test('keeps extended personal health reads explicit while allowing public catalog lookup', async () => {
    const tools = await resolve({ deviceAccess: { 'health.electrocardiogram.read': 'requested' } });
    for (const id of ['health_query_data', 'health_get_record']) {
      expect(tools.find((tool) => tool.providerName === id)).toMatchObject({
        approval: 'ask',
        autoApprovalEligible: false,
      });
    }
    expect(approvalOf(tools, 'health_list_data_types')).toBe('auto');
    const publicCatalog = await resolve({});
    expect(capabilityIds(publicCatalog)).toContain('health_list_data_types');
  });

  test('offers each web tool only when its provider is configured', async () => {
    const unconfigured = await resolve({});
    expect(capabilityIds(unconfigured)).not.toContain('web_search');
    expect(capabilityIds(unconfigured)).not.toContain('web_fetch');

    const searchOnly = await resolve({ webSearchProviders: { searchKeywords: true } });
    expect(capabilityIds(searchOnly)).toContain('web_search');
    expect(capabilityIds(searchOnly)).not.toContain('web_fetch');
    expect(approvalOf(searchOnly, 'web_search')).toBe('auto');
  });

  test('omits web tools when the persisted provider is unknown or unsupported for that capability', async () => {
    const deps = dependencies({});
    const source = createSystemCapabilitySource(SERVICES, {
      ...deps,
      preference: {
        get: jest.fn(async (key: string) => {
          if (key === 'chat.web_search.default_search_keywords_provider') {
            return 'removed-provider';
          }
          if (key === 'chat.web_search.default_fetch_urls_provider') {
            return 'tavily';
          }
          return null;
        }),
      } as unknown as SystemCapabilitySourceDependencies['preference'],
    });
    const tools = await source.getTools({
      sessionId: 'session-1',
      agentId: 'agent-1',
      askUser: noAskUser,
      documentParserMode: 'anydoc',
      model: MODEL,
      acceptsImages: true,
      resources: TURN_RESOURCES,
    });
    expect(capabilityIds(tools)).not.toContain('web_search');
    expect(capabilityIds(tools)).not.toContain('web_fetch');
  });

  test('keeps unrelated built-in tools when fetchUrls provider is a malformed array and resolveServiceIdentity runs', async () => {
    const preferences: PreferenceSchema = {
      ...PreferenceDefaults,
      'chat.web_search.default_fetch_urls_provider': [
        'jina',
      ] as unknown as PreferenceSchema['chat.web_search.default_fetch_urls_provider'],
    };
    const preferenceReader = {
      get: jest.fn(async (key: PreferenceKeyType) => preferences[key]),
    } as unknown as PreferenceService;
    const service = new WebSearchService(preferenceReader);
    const deps = dependencies({});
    const source = createSystemCapabilitySource(SERVICES, {
      ...deps,
      preference: preferenceReader,
      webSearch: {
        fetchUrls: jest.fn(),
        searchKeywords: jest.fn(),
        resolveServiceIdentity: service.resolveServiceIdentity.bind(service),
      },
    });
    const tools = await source.getTools({
      sessionId: 'session-1',
      agentId: 'agent-1',
      askUser: noAskUser,
      documentParserMode: 'anydoc',
      model: MODEL,
      acceptsImages: true,
      resources: TURN_RESOURCES,
    });
    expect(capabilityIds(tools)).not.toContain('web_fetch');
    expect(capabilityIds(tools)).toContain('read_file');
    expect(capabilityIds(tools)).toContain('write_file');
  });

  test('omits main-conversation capabilities for delegated subagents without querying SSH or desktop backends', async () => {
    const ssh = {
      isAvailable: jest.fn(() => true),
      listAgentConnections: jest.fn(),
      resolveAgentTarget: jest.fn(),
      executeForAgent: jest.fn(),
      filesForAgent: jest.fn(),
      downloadForAgent: jest.fn(),
      uploadForAgent: jest.fn(),
    };
    const desktopConnections = {
      list: jest.fn(async () => ({ items: [] })),
      getById: jest.fn(),
    };
    const source = createSystemCapabilitySource(
      {
        ...SERVICES,
        ssh: ssh as never,
        mcpManagement: {
          servers: { list: jest.fn(), getById: jest.fn() },
          mutations: { create: jest.fn(), update: jest.fn() },
        } as never,
        desktopDispatch: {
          connections: desktopConnections,
          remoteAgent: { open: jest.fn() },
          preference: { get: jest.fn(), set: jest.fn() },
          createTextArtifact: jest.fn(),
        } as never,
      },
      dependencies({
        deviceAccess: { 'calendar.read': 'granted', 'calendar.write': 'granted' },
        webSearchProviders: { searchKeywords: true, fetchUrls: true },
      }),
    );

    const tools = await source.getTools({
      sessionId: 'child-session',
      agentId: 'agent-1',
      delegated: true,
      askUser: noAskUser,
      documentParserMode: 'anydoc',
      model: MODEL,
      acceptsImages: true,
      resources: TURN_RESOURCES,
    });
    const ids = capabilityIds(tools);

    expect(ssh.isAvailable).not.toHaveBeenCalled();
    expect(ssh.resolveAgentTarget).not.toHaveBeenCalled();
    expect(desktopConnections.list).not.toHaveBeenCalled();
    for (const excluded of [
      'ask_user_question',
      'ssh_list_connections',
      'ssh_execute',
      'desktop_list_devices',
      'desktop_dispatch_task',
      'agent_list',
      'agent_update',
      'agent_set_mcp_binding',
      'mcp_list_servers',
      'mcp_create_server',
      'list_installed_skills',
      'library_authorize_file',
      'library_create_folder',
      'library_move_item',
      'library_rename_item',
      'library_trash_item',
      'library_restore_item',
    ]) {
      expect(ids).not.toContain(excluded);
    }
    for (const kept of [
      'read_file',
      'write_file',
      'edit_file',
      'search_file_content',
      'library_search_files',
      'library_read_file',
      'library_list_folders',
      'library_list_trash',
      'web_search',
      'web_fetch',
      'calendar_list_events',
      'calendar_create_event',
    ]) {
      expect(ids).toContain(kept);
    }
  });

  test('offers both configured web tools', async () => {
    const tools = await resolve({
      webSearchProviders: { fetchUrls: true, searchKeywords: true },
    });

    expect(capabilityIds(tools)).toContain('web_search');
    expect(capabilityIds(tools)).toContain('web_fetch');
  });

  test.each([
    [true, true, ['web_search', 'web_fetch']],
    [true, false, ['web_search']],
    [false, true, ['web_fetch']],
    [false, false, []],
  ] as const)(
    'matches the full catalog for configured web providers (%s, %s)',
    async (search, fetch, expected) => {
      const scenario = { webSearchProviders: { searchKeywords: search, fetchUrls: fetch } };
      const source = createSystemCapabilitySource(SERVICES, dependencies(scenario));
      const tools = await source.getWebTools!({
        model: MODEL,
        resources: TURN_RESOURCES,
      });
      expect(capabilityIds(tools)).toEqual(expected);
      const full = (await resolve(scenario)).filter(
        ({ providerName }) => providerName === 'web_search' || providerName === 'web_fetch',
      );
      expect(tools).toEqual(full.map((tool) => ({ ...tool, execute: expect.any(Function) })));
      for (const tool of tools) {
        expect(tool).toMatchObject({
          effect: 'read',
          approval: 'auto',
          autoApprovalEligible: true,
        });
      }
    },
  );

  test('omits web functions when the selected model cannot call tools', async () => {
    const deps = dependencies({
      supportsToolCalling: false,
      webSearchProviders: { searchKeywords: true, fetchUrls: true },
      resolveServiceIdentity: jest.fn(),
    });
    const source = createSystemCapabilitySource(SERVICES, deps);
    await expect(source.getWebTools!({ model: MODEL, resources: TURN_RESOURCES })).resolves.toEqual(
      [],
    );
    expect(deps.preference?.get).not.toHaveBeenCalled();
    expect(deps.webSearch?.resolveServiceIdentity).not.toHaveBeenCalled();
  });

  test('resolves web tools without discovering or instantiating other tool families', async () => {
    const deps = dependencies({ webSearchProviders: { searchKeywords: true, fetchUrls: true } });
    const getStatuses = jest.fn();
    const request = jest.fn();
    const painting = jest.fn(() => deps.painting!);
    const getReadyTranscriptionEngine = jest.fn();
    const list = jest.fn();
    const isAvailable = jest.fn();
    const resolveAgentTarget = jest.fn();
    const getSandbox = jest.fn(() => null);
    const source = createSystemCapabilitySource(
      {
        ...SERVICES,
        desktopDispatch: {
          connections: { list, getById: jest.fn() },
          remoteAgent: { open: jest.fn() },
          preference: { get: jest.fn(), set: jest.fn() },
          createTextArtifact: jest.fn(),
        },
        ssh: {
          isAvailable,
          resolveAgentTarget,
          listAgentConnections: jest.fn(),
          executeForAgent: jest.fn(),
          filesForAgent: jest.fn(),
          downloadForAgent: jest.fn(),
          uploadForAgent: jest.fn(),
        },
      },
      Object.defineProperties(
        {
          ...deps,
          devicePermissions: { getStatuses, request },
          voice: { getReadyTranscriptionEngine, transcribeAudio: jest.fn() },
        },
        {
          painting: {
            enumerable: true,
            get: () => painting(),
          },
          jsSandbox: {
            enumerable: true,
            get: () => getSandbox(),
          },
        },
      ),
    );

    const tools = await source.getWebTools!({ model: MODEL, resources: TURN_RESOURCES });
    expect(capabilityIds(tools)).toEqual(['web_search', 'web_fetch']);
    for (const discover of [
      getStatuses,
      request,
      painting,
      getReadyTranscriptionEngine,
      list,
      isAvailable,
      resolveAgentTarget,
      getSandbox,
    ]) {
      expect(discover).not.toHaveBeenCalled();
    }
  });

  test('settles a Data API error propagated from a web lookup through the turn wrapper', async () => {
    const controller = new AbortController();
    const error = new DataApiError(ErrorCode.INVALID_OPERATION, 'Turn resources are unavailable.');
    const source = createSystemCapabilitySource(SERVICES, {
      ...dependencies({ webSearchProviders: { searchKeywords: true } }),
      webSearch: {
        searchKeywords: async () => {
          controller.abort(error);
          throw error;
        },
        fetchUrls: jest.fn(),
      },
    });
    const [search] = await source.getWebTools!({ model: MODEL, resources: TURN_RESOURCES });
    await expect(
      search!.execute({
        input: { query: 'Cherry' },
        signal: controller.signal,
        toolCallId: 'search',
        turnId: 'turn-1',
      }),
    ).resolves.toEqual({
      value: { status: 'error', code: error.code, message: error.message },
      artifacts: [],
    });
  });

  test('uses the captured service identities for web-only calls', async () => {
    const searchIdentity = {
      kind: 'remote',
      providerId: 'exa-mcp',
      isOfficialDirect: true,
    } as const;
    const fetchIdentity = { kind: 'remote', providerId: 'jina', isOfficialDirect: true } as const;
    const searchKeywords = jest.fn(async () => ({
      providerId: searchIdentity.providerId,
      capability: 'searchKeywords' as const,
      inputs: ['Cherry'],
      results: [],
    }));
    const url = 'https://example.com/page';
    const fetchUrls = jest.fn(async () => ({
      providerId: fetchIdentity.providerId,
      capability: 'fetchUrls' as const,
      inputs: [url],
      results: [],
    }));
    const source = createSystemCapabilitySource(SERVICES, {
      ...dependencies({ webSearchProviders: { searchKeywords: true, fetchUrls: true } }),
      webSearch: {
        searchKeywords,
        fetchUrls,
        resolveServiceIdentity: async (capability) =>
          capability === 'searchKeywords' ? searchIdentity : fetchIdentity,
      },
    });
    const [search, fetch] = await source.getWebTools!({ model: MODEL, resources: TURN_RESOURCES });
    const call = { signal: new AbortController().signal, turnId: 'turn-1' };
    await search!.execute({ ...call, toolCallId: 'search', input: { query: 'Cherry' } });
    await fetch!.execute({ ...call, toolCallId: 'fetch', input: { urls: [url] } });

    expect(searchKeywords).toHaveBeenCalledWith(
      { providerId: searchIdentity.providerId, keywords: ['Cherry'] },
      { signal: call.signal, expectedServiceIdentity: searchIdentity },
    );
    expect(fetchUrls).toHaveBeenCalledWith(
      { providerId: fetchIdentity.providerId, urls: [url] },
      { signal: call.signal, expectedServiceIdentity: fetchIdentity },
    );
  });

  test.each([
    ['default', {}, ['web:exa', 'web:jina']],
    [
      'custom',
      {
        'chat.web_search.provider_overrides': {
          'exa-mcp': { capabilities: { searchKeywords: { apiHost: 'https://a.custom.test' } } },
          jina: { capabilities: { fetchUrls: { apiHost: 'https://b.custom.test' } } },
        },
      },
      ['web', 'web'],
    ],
    [
      'unresolved',
      {
        'chat.web_search.provider_overrides': {
          'exa-mcp': { capabilities: { searchKeywords: { apiHost: 'ftp://mcp.exa.ai/mcp' } } },
        },
      },
      ['web', 'web:jina'],
    ],
    ['legacy', {}, ['web', 'web']],
  ] satisfies [string, Partial<PreferenceSchema>, string[]][])(
    'freezes web service identities from the %s scope',
    async (scenario, overrides, groups) => {
      const preferences = { ...PreferenceDefaults, ...overrides };
      const service = new WebSearchService({
        get: async (key: PreferenceKeyType) => preferences[key],
      } as PreferenceService);
      const resolveServiceIdentity = jest.fn(service.resolveServiceIdentity.bind(service));
      const catalogScenario = {
        webSearchProviders: { fetchUrls: true, searchKeywords: true },
        resolveServiceIdentity: scenario === 'legacy' ? undefined : resolveServiceIdentity,
      };
      const tools = await resolve(catalogScenario);
      const source = createSystemCapabilitySource(SERVICES, dependencies(catalogScenario));
      const webOnly = await source.getWebTools!({ model: MODEL, resources: TURN_RESOURCES });
      for (const catalog of [tools, webOnly]) {
        expect(
          ['web_search', 'web_fetch'].map(
            (id) => catalog.find((tool) => tool.providerName === id)?.failureGroup,
          ),
        ).toEqual(groups);
      }
      if (scenario !== 'legacy') {
        expect(resolveServiceIdentity.mock.calls).toEqual([
          ['searchKeywords'],
          ['fetchUrls'],
          ['searchKeywords'],
          ['fetchUrls'],
        ]);
      }
    },
  );

  test('offers Agent management for conversation tasks', async () => {
    const tools = await resolve({});

    expect(capabilityIds(tools)).toEqual(
      expect.arrayContaining(['agent_create', 'agent_get', 'agent_list', 'agent_update']),
    );
    expect(capabilityIds(tools)).toContain('ask_user_question');
  });

  test('binds the Host response channel into ask_user_question with the calling turn', async () => {
    const answer = {
      answers: [{ questionId: 'pick', selectedOptionIds: ['a'], text: '', skipped: false }],
    };
    const askUser = jest.fn<ReturnType<AskUserQuestion>, Parameters<AskUserQuestion>>(
      async () => answer,
    );
    const tools = await resolve({}, { askUser });
    const question = {
      questions: [
        {
          id: 'pick',
          question: 'Which?',
          selection: 'single',
          options: [
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B' },
          ],
        },
      ],
    };
    const ask = tools.find((tool) => tool.providerName === 'ask_user_question');
    if (!ask) throw new Error('ask_user_question was not available.');

    const result = await ask.execute({
      input: question,
      signal: new AbortController().signal,
      toolCallId: 'question-1',
      turnId: 'turn-7',
    });

    expect(askUser).toHaveBeenCalledWith(
      question,
      expect.objectContaining({ toolCallId: 'question-1', turnId: 'turn-7' }),
    );
    expect(result.value).toMatchObject({
      ...answer,
      selectedOptions: [{ questionId: 'pick', options: [{ id: 'a', label: 'A' }] }],
    });
  });

  test('returns batch answers and selected labels associated by question ID', async () => {
    const answer = {
      answers: [
        { questionId: 'second', selectedOptionIds: ['a'], text: 'Extra', skipped: false },
        { questionId: 'first', selectedOptionIds: [], text: '', skipped: true },
      ],
    };
    const askUser = jest.fn<ReturnType<AskUserQuestion>, Parameters<AskUserQuestion>>(
      async () => answer,
    );
    const tools = await resolve({}, { askUser });
    const ask = tools.find((tool) => tool.providerName === 'ask_user_question')!;
    const result = await ask.execute({
      input: {
        questions: [
          {
            id: 'first',
            question: 'Choose',
            selection: 'single',
            options: [{ id: 'a', label: 'City' }],
          },
          {
            id: 'second',
            question: 'Choose',
            selection: 'multiple',
            options: [{ id: 'a', label: 'Food' }],
          },
        ],
      },
      signal: new AbortController().signal,
      toolCallId: 'batch',
      turnId: 'turn',
    });
    expect(result.value).toEqual({
      ...answer,
      selectedOptions: [
        { questionId: 'second', options: [{ id: 'a', label: 'Food' }] },
        { questionId: 'first', options: [] },
      ],
    });
  });

  test('offers image generation on demand only with a drawing model and explicit consent', async () => {
    const withoutModel = await resolve({ paintingModel: null });
    expect(capabilityIds(withoutModel)).not.toContain('generate_image');

    const enabled = await resolve({
      paintingModel: paintingModel(),
    });
    expect(capabilityIds(enabled)).toContain('generate_image');
    expect(approvalOf(enabled, 'generate_image')).toBe('ask');
    // Spending provider quota needs consent even under the global auto mode.
    const tool = enabled.find((candidate) => candidate.providerName === 'generate_image');
    expect(tool?.autoApprovalEligible).toBe(false);
    expect(tool?.deferred).toBe(true);
  });

  test('omits iOS-only capabilities on Android', async () => {
    const tools = await resolve(
      { deviceAccess: { 'reminders.read': 'granted' } },
      { platform: 'android' },
    );

    expect(capabilityIds(tools)).not.toContain('reminder_list_items');
  });

  test('returns nothing for a model that cannot call tools', async () => {
    const tools = await resolve({ supportsToolCalling: false });

    expect(tools).toEqual([]);
  });

  test('describes every tool with a stable built-in ref and JSON Schema input', async () => {
    const tools = await resolve({
      deviceAccess: { 'location.read': 'granted' },
      jsSandbox: { run: jest.fn(), startBridge: jest.fn() },
      paintingModel: paintingModel(),
      webSearchProviders: { fetchUrls: true, searchKeywords: true },
    });

    for (const tool of tools) {
      expect(tool.ref.source).toBe('builtin');
      expect(tool.providerName).toBe(
        tool.ref.source === 'builtin' ? tool.ref.capabilityId : undefined,
      );
      expect(tool.description.length).toBeGreaterThan(0);
      expect(tool.inputSchema).toMatchObject({ type: 'object' });
      expect(tool.inputSchema).not.toHaveProperty('$schema');
      // Strict provider converters reject allOf, such as two regexes on one string.
      expect(JSON.stringify(tool.inputSchema)).not.toContain('"allOf"');
    }
  });

  test('advertises staged writes before the assistant is reserved but stages nothing without that binding', async () => {
    const grantFile = jest.fn();
    const tools = await createSystemCapabilitySource(SERVICES, dependencies({})).getTools({
      acceptsImages: true,
      askUser: noAskUser,
      documentParserMode: 'builtin',
      model: MODEL,
      sessionId: 'session',
      resolveUsageAttribution: () => ({
        source: { type: 'agent', id: 'agent', name: 'Agent', icon: null },
        messageRef: null,
      }),
      resources: { ...TURN_RESOURCES, grantFile },
    });
    const writeFile = tools.find((tool) => tool.providerName === 'write_file')!;
    expect(writeFile.inputSchema).toMatchObject({ properties: { part: { type: 'integer' } } });
    const result = await writeFile.execute({
      input: { mode: 'part', part: 1, content: 'start', filename: 'report.txt' },
      signal: new AbortController().signal,
      toolCallId: 'call-1',
      turnId: 'turn-1',
    });
    expect(result).toMatchObject({
      value: { status: 'error', code: 'write_unavailable' },
      artifacts: [],
    });
    expect(grantFile).not.toHaveBeenCalled();
  });

  test('grants a created artifact before returning the built-in tool result', async () => {
    const entry = FileEntrySchema.parse({
      createdAt: 1,
      filename: 'report.txt',
      id: '00000000-0000-7000-8000-000000000001',
      mediaType: 'text/plain',
      provenance: 'generated',
      size: 6,
      updatedAt: 1,
    });
    jest.spyOn(fileContent, 'createTextEntry').mockResolvedValueOnce(entry);
    const grantFile = jest.fn();
    const resources: TurnToolResources = {
      availableFiles: new Map(),
      draftFileEntryIds: new Set(),
      fileEntryIds: new Set(),
      grantFile,
    };
    const source = createSystemCapabilitySource(SERVICES, dependencies({}));
    const tools = await source.getTools({
      acceptsImages: true,
      askUser: noAskUser,
      documentParserMode: 'builtin',
      model: MODEL,
      resources,
    });
    const writeFile = tools.find((tool) => tool.providerName === 'write_file');
    if (!writeFile) throw new Error('write_file was not available.');

    const result = await writeFile.execute({
      input: { content: 'report', filename: 'report.txt' },
      signal: new AbortController().signal,
      toolCallId: 'call-1',
      turnId: 'turn-1',
    });

    expect(grantFile).toHaveBeenCalledWith(entry.id);
    expect(result.artifacts[0]?.ref).toEqual({
      kind: 'managed-file',
      fileEntryId: entry.id,
    });
  });

  test('grants an edited derivative before returning the built-in tool result', async () => {
    const sourceId = '00000000-0000-7000-8000-000000000001';
    jest
      .spyOn(fileLibraryService, 'fileForEntry')
      .mockResolvedValue({ folderId: null, name: 'notes.txt' } as never);
    const entry = FileEntrySchema.parse({
      createdAt: 2,
      filename: 'notes.txt',
      id: '00000000-0000-7000-8000-000000000002',
      mediaType: 'text/plain',
      provenance: 'generated',
      size: 3,
      updatedAt: 2,
    });
    jest.spyOn(managedFileResolver, 'resolveAvailable').mockResolvedValueOnce(
      new Map([
        [
          sourceId,
          {
            fileEntryId: sourceId,
            mediaType: 'text/plain',
            name: 'notes.txt',
            size: 3,
          },
        ],
      ]) as Awaited<ReturnType<typeof managedFileResolver.resolveAvailable>>,
    );
    jest
      .spyOn(managedFileResolver, 'readAsBytes')
      .mockResolvedValueOnce(new TextEncoder().encode('old'));
    jest.spyOn(fileContent, 'createTextEntry').mockResolvedValueOnce(entry);
    const grantFile = jest.fn();
    const source = createSystemCapabilitySource(SERVICES, dependencies({}));
    const tools = await source.getTools({
      acceptsImages: true,
      askUser: noAskUser,
      documentParserMode: 'builtin',
      model: MODEL,
      resources: {
        availableFiles: new Map(),
        draftFileEntryIds: new Set(),
        fileEntryIds: new Set([sourceId]),
        grantFile,
      },
    });
    const editFile = tools.find((tool) => tool.providerName === 'edit_file');
    if (!editFile) throw new Error('edit_file was not available.');

    const result = await editFile.execute({
      input: { file_entry_id: sourceId, old_string: 'old', new_string: 'new' },
      signal: new AbortController().signal,
      toolCallId: 'call-2',
      turnId: 'turn-1',
    });

    expect(grantFile).toHaveBeenCalledWith(entry.id);
    expect(result.artifacts[0]).toMatchObject({
      ref: { kind: 'managed-file', fileEntryId: entry.id },
      kind: 'derived',
    });
  });

  test('publishes and grants Office output in the conversation workspace', async () => {
    const folderId = '00000000-0000-7000-8000-000000000009';
    jest.spyOn(fileLibraryService, 'folder').mockResolvedValue({
      id: folderId,
      name: 'Reports',
      parentId: null,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    });
    const entry = FileEntrySchema.parse({
      createdAt: 1,
      updatedAt: 1,
      filename: 'report.docx',
      id: '00000000-0000-7000-8000-000000000001',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      provenance: 'generated',
      size: 4,
    });
    const save = jest.spyOn(fileContent, 'createFileEntry').mockResolvedValueOnce(entry);
    const grantFile = jest.fn();
    const source = createSystemCapabilitySource(
      SERVICES,
      dependencies({
        jsSandbox: {
          files: true,
          run: async ({ onSettled }) => {
            onSettled?.();
            return {
              status: 'ok',
              result: '4',
              logs: '',
              logsTruncated: false,
              durationMs: 1,
            };
          },
        },
      }),
    );
    const tools = await source.getTools({
      acceptsImages: true,
      askUser: noAskUser,
      documentParserMode: 'builtin',
      model: MODEL,
      resources: { ...TURN_RESOURCES, grantFile },
      workspaceFolderId: folderId,
    });
    const tool = tools.find((tool) => tool.providerName === 'create_document')!;
    const result = await tool.execute({
      input: {
        filename: 'report.docx',
        spec: { version: 1, blocks: [{ type: 'paragraph', text: 'Report' }] },
      },
      signal: new AbortController().signal,
      toolCallId: 'office-call',
      turnId: 'turn',
    });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ folderId, workspaceFolderId: folderId }),
      expect.any(AbortSignal),
    );
    expect(result.artifacts[0]?.ref.fileEntryId).toBe(entry.id);
    expect(grantFile).toHaveBeenCalledWith(entry.id);
  });

  test('rewrites a draft this turn produced instead of deriving a copy', async () => {
    const draftId = '00000000-0000-7000-8000-000000000001';
    jest
      .spyOn(fileLibraryService, 'fileForEntry')
      .mockResolvedValue({ folderId: null, name: 'notes.txt' } as never);
    const entry = FileEntrySchema.parse({
      createdAt: 2,
      filename: 'notes.txt',
      id: draftId,
      mediaType: 'text/plain',
      provenance: 'generated',
      size: 3,
      updatedAt: 3,
    });
    jest
      .spyOn(managedFileResolver, 'resolveAvailable')
      .mockResolvedValueOnce(
        new Map([
          [draftId, { fileEntryId: draftId, mediaType: 'text/plain', name: 'notes.txt', size: 3 }],
        ]) as Awaited<ReturnType<typeof managedFileResolver.resolveAvailable>>,
      );
    jest
      .spyOn(managedFileResolver, 'readAsBytes')
      .mockResolvedValueOnce(new TextEncoder().encode('old'));
    const createTextEntry = jest.spyOn(fileContent, 'createTextEntry');
    const rewriteTextEntry = jest
      .spyOn(fileContent, 'rewriteTextEntry')
      .mockResolvedValueOnce(entry);
    const grantFile = jest.fn();
    const source = createSystemCapabilitySource(SERVICES, dependencies({}));
    const tools = await source.getTools({
      acceptsImages: true,
      askUser: noAskUser,
      documentParserMode: 'builtin',
      model: MODEL,
      resources: {
        availableFiles: new Map(),
        draftFileEntryIds: new Set([draftId]),
        fileEntryIds: new Set([draftId]),
        grantFile,
      },
    });
    const editFile = tools.find((tool) => tool.providerName === 'edit_file');
    if (!editFile) throw new Error('edit_file was not available.');

    const result = await editFile.execute({
      input: { file_entry_id: draftId, old_string: 'old', new_string: 'new' },
      signal: new AbortController().signal,
      toolCallId: 'call-3',
      turnId: 'turn-1',
    });

    expect(rewriteTextEntry).toHaveBeenCalledWith(
      {
        aiOperation: 'edit',
        data: 'new',
        id: draftId,
        folderId: null,
        expectedName: 'notes.txt',
        baseUpdatedAt: undefined,
        workspaceFolderId: null,
        saveToLibrary: true,
      },
      expect.any(AbortSignal),
    );
    expect(createTextEntry).not.toHaveBeenCalled();
    expect(grantFile).not.toHaveBeenCalled();
    expect(result.artifacts).toEqual([]);
    expect(result.value).toMatchObject({ status: 'edited', fileEntryId: draftId });
  });

  test('scopes read_file to the turn ledger', async () => {
    const knownId = '00000000-0000-7000-8000-000000000001';
    const unknownId = '00000000-0000-7000-8000-000000000009';
    jest
      .spyOn(managedFileResolver, 'resolveAvailable')
      .mockResolvedValue(
        new Map([
          [knownId, { fileEntryId: knownId, mediaType: 'text/plain', name: 'notes.txt', size: 3 }],
        ]) as Awaited<ReturnType<typeof managedFileResolver.resolveAvailable>>,
      );
    jest
      .spyOn(managedFileResolver, 'readAsBytes')
      .mockResolvedValue(new TextEncoder().encode('a\nb'));
    const source = createSystemCapabilitySource(SERVICES, dependencies({}));
    const tools = await source.getTools({
      acceptsImages: true,
      askUser: noAskUser,
      documentParserMode: 'builtin',
      model: MODEL,
      resources: { ...TURN_RESOURCES, fileEntryIds: new Set([knownId]) },
    });
    const readFile = tools.find((tool) => tool.providerName === 'read_file');
    if (!readFile) throw new Error('read_file was not available.');
    const signal = new AbortController().signal;

    const known = await readFile.execute({
      input: { file_entry_id: knownId },
      signal,
      toolCallId: 'c4',
      turnId: 'turn-1',
    });
    const unknown = await readFile.execute({
      input: { file_entry_id: unknownId },
      signal,
      toolCallId: 'c5',
      turnId: 'turn-1',
    });

    expect(known.value).toMatchObject({ status: 'ok', text: 'a\nb', totalLines: 2 });
    expect(unknown.value).toMatchObject({ status: 'error' });
  });

  test('shared Linux is offered without a folder, with no Cherry file parameters', async () => {
    const projects = {
      sharedLinux: () => true,
      available: jest.fn(async () => true),
      execute: jest.fn(),
    };
    const tool = (await resolve({}, { projects })).find(
      (item) => item.providerName === 'run_workspace',
    );
    expect(tool?.deferred).toBe(true);
    expect(Object.keys((tool?.inputSchema as { properties: object }).properties)).toEqual([
      'action',
      'args',
    ]);
    expect(projects.execute).not.toHaveBeenCalled();
  });

  test('keeps legacy Linux deferred and omits unavailable runners', async () => {
    jest.spyOn(fileLibraryService, 'folder').mockResolvedValue({
      id: 'folder-1',
      parentId: null,
      name: 'Workspace',
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    } as never);
    const projects = { available: jest.fn(async () => false), execute: jest.fn() };
    expect(capabilityIds(await resolve({}, { projects }))).not.toContain('run_workspace');
    expect(projects.available).not.toHaveBeenCalled();
    const scenario = { workspaceFolderId: 'folder-1' };
    expect(capabilityIds(await resolve(scenario, { projects }))).not.toContain('run_workspace');
    projects.available.mockResolvedValue(true);
    const tool = (await resolve(scenario, { projects })).find(
      (item) => item.providerName === 'run_workspace',
    );
    expect(tool).toMatchObject({
      executionContext: { location: 'local', scope: 'isolated', workingDirectory: '/data/project' },
      deferred: true,
      approval: 'ask',
      autoApprovalEligible: true,
      effect: 'write',
    });
    expect(tool?.requiresApproval).toBeUndefined();
    expect(Object.keys((tool?.inputSchema as { properties: object }).properties)).toEqual([
      'action',
      'args',
    ]);
  });

  test.each(['android', 'ios'])(
    '%s offers a mounted project directly without starting Linux or opening SSH',
    async (platform) => {
      const folder = {
        id: 'folder-1',
        parentId: null,
        name: 'Workspace',
        createdAt: 1,
        updatedAt: 1,
        deletedAt: null,
      };
      const lookup = jest.spyOn(fileLibraryService, 'folder').mockResolvedValue(folder);
      const projects = { available: async () => true, execute: jest.fn(), sharedLinux: () => true };
      const ssh = {
        isAvailable: () => true,
        listAgentConnections: jest.fn(),
        resolveAgentTarget: async () => null,
        executeForAgent: jest.fn(),
        filesForAgent: jest.fn(),
        downloadForAgent: jest.fn(),
        uploadForAgent: jest.fn(),
      };
      const options = { platform, projects, ssh, sessionId: 'conversation' };
      const tools = await resolve({ workspaceFolderId: 'folder-1' }, options);
      const local = tools.find((item) => item.providerName === 'run_workspace');
      expect(local).toMatchObject({
        executionContext: { location: 'local', scope: 'project', workingDirectory: '/workspace' },
        deferred: false,
        approval: 'ask',
        autoApprovalEligible: true,
      });
      expect(local?.description).toContain('start in /workspace');
      expect(local?.approvalInput?.({ action: 'run', args: ['ls'] })).toMatchObject({
        projectMounted: true,
      });
      expect(tools.filter((item) => item.providerName.startsWith('ssh_'))).toMatchObject([
        { providerName: 'ssh_list_connections', deferred: true },
      ]);
      const unlinked = await resolve({}, options);
      expect(unlinked.find((item) => item.providerName === 'run_workspace')).toMatchObject({
        executionContext: { location: 'local', scope: 'shared', workingDirectory: '/data/project' },
        deferred: true,
        description: expect.stringContaining('/data/project'),
      });
      lookup.mockResolvedValue({ ...folder, name: '' });
      expect(capabilityIds(await resolve({ workspaceFolderId: folder.id }, options))).toEqual(
        expect.arrayContaining(['run_workspace', 'list_workspace']),
      );
      for (const invalid of [null, { ...folder, deletedAt: 2 }]) {
        lookup.mockResolvedValue(invalid);
        const ids = capabilityIds(await resolve({ workspaceFolderId: folder.id }, options));
        expect(ids).not.toContain('run_workspace');
        expect(ids).not.toContain('list_workspace');
      }
      expect(projects.execute).not.toHaveBeenCalled();
      expect(ssh.listAgentConnections).not.toHaveBeenCalled();
      expect(ssh.executeForAgent).not.toHaveBeenCalled();
    },
  );

  test('exports portable JSON Schemas with object items for every built-in tool', async () => {
    jest.spyOn(fileLibraryService, 'folder').mockResolvedValue({
      id: 'folder-1',
      parentId: null,
      name: 'Workspace',
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    } as never);
    const sshProfile: SshTarget = {
      selectionId: 'selection',
      profile: {
        id: 'connection',
        revision: 'revision',
        name: 'Router',
        host: 'router.local',
        port: 22,
        username: 'admin',
        authMethod: 'password',
        fingerprint: 'SHA256:key',
        isEnabled: true,
        remoteDirectory: '/srv/project',
        aiPermissions: { read: true, writeAndExecute: true },
      },
    };
    const source = createSystemCapabilitySource(
      {
        ...SERVICES,
        application: { serviceSetup: {} } as NonNullable<SystemCapabilityServices['application']>,
        projects: { available: async () => true, execute: jest.fn() },
        agentConfiguration: {
          create: jest.fn(),
          get: jest.fn(),
          list: jest.fn(),
          update: jest.fn(),
        } as unknown as SystemCapabilityServices['agentConfiguration'],
        mcpManagement: {
          servers: { list: jest.fn(), getById: jest.fn() },
          mutations: { createServer: jest.fn(), updateServer: jest.fn() },
        },
        browser: {
          isAvailable: () => true,
          checkOpenAccess: jest.fn(),
          open: jest.fn(),
          use: jest.fn(),
          capture: jest.fn(),
          activity: () => null,
        },
        ssh: {
          isAvailable: () => true,
          listAgentConnections: async () => [],
          resolveAgentTarget: async () => sshProfile,
          executeForAgent: jest.fn(),
          filesForAgent: jest.fn(),
          downloadForAgent: jest.fn(),
          uploadForAgent: jest.fn(),
        },
        desktopDispatch: {
          connections: {
            list: async () => ({
              items: [
                {
                  id: 'pc',
                  name: 'Work',
                  defaultName: 'Desktop',
                  alias: 'Work',
                  configuredEndpoints: [],
                  lastFetchedAt: null,
                  status: 'paired',
                  capabilities: ['agent'],
                },
              ],
              total: 1,
            }),
            getById: jest.fn(),
          },
          remoteAgent: { open: jest.fn() },
          preference: { get: jest.fn(), set: jest.fn() },
          createTextArtifact: jest.fn(),
        },
      },
      {
        ...dependencies({
          deviceAccess: {
            'calendar.read': 'granted',
            'calendar.write': 'granted',
            ...Object.fromEntries(
              HEALTH_PERMISSION_SCOPES.map((scope) => [scope, 'granted' as const]),
            ),
            'location.read': 'granted',
            'reminders.read': 'granted',
            'reminders.write': 'granted',
          },
          jsSandbox: { run: jest.fn(), files: true, startBridge: jest.fn() },
          paintingModel: (() => {
            const basePainting = paintingModel();
            return {
              ...basePainting,
              model: {
                ...basePainting.model,
                imageGeneration: {
                  modes: {
                    generate: {
                      supports: {
                        background: { type: 'enum', options: ['auto', 'transparent', 'opaque'] },
                      },
                    },
                  },
                },
              },
            };
          })(),
          voice: {
            getReadyTranscriptionEngine: async () => 'sensevoice',
            transcribeAudio: jest.fn(),
          },
          webSearchProviders: { fetchUrls: true, searchKeywords: true },
          workspaceFolderId: 'folder-1',
        }),
        platform: 'ios',
      },
    );
    const tools = await source.getTools({
      sessionId: 'session-1',
      acceptsImages: true,
      askUser: noAskUser,
      documentParserMode: 'builtin',
      model: MODEL,
      resources: TURN_RESOURCES,
      agentId: 'agent-1',
      workspaceFolderId: 'folder-1',
      resolveUsageAttribution: () => ({
        source: { type: 'agent', id: 'agent', name: 'Agent', icon: null },
        messageRef: null,
      }),
    });

    const applications = tools.filter((tool) =>
      builtInToolsWithPromptRole('application').has(tool.providerName),
    );
    expect(applications).toHaveLength(16);
    const connection = applications.find((tool) => tool.providerName === 'service_connect')!;
    expect(connection.requiresApproval?.({ kind: 'provider' })).toBe(false);
    expect(connection.requiresApproval?.({ kind: 'provider', target: 'openrouter' })).toBe(true);
    expect(applications.every((tool) => tool.deferred)).toBe(true);
    const catalog = { tools: applications, pluginGuides: [], mcpNamespaces: [] };
    expect(selectTurnTools(catalog, 'auto', { delegated: true }).tools).toEqual([]);
    expect(
      selectTurnTools(catalog, 'auto', { readOnlyTools: true })
        .tools.map((tool) => tool.providerName)
        .sort(),
    ).toEqual(['model_list', 'provider_list', 'settings_get', 'usage_summary']);
    expect(
      selectTurnTools(catalog, 'auto', {})
        .tools.filter((tool) => tool.approval === 'ask')
        .map((tool) => tool.providerName)
        .sort(),
    ).toEqual([
      'diagnose_issue',
      'history_read',
      'history_search',
      'session_restore',
      'session_set_model',
      'session_trash',
      'workspace_set',
    ]);
    const actualNames = new Set(tools.map((tool) => tool.providerName));
    expect(tools.find((tool) => tool.providerName === 'browser_open')).toMatchObject({
      approval: 'ask',
      autoApprovalEligible: true,
      checkTurnAccess: expect.any(Function),
    });
    expect(tools.find((tool) => tool.providerName === 'browser_capture')).toMatchObject({
      approval: 'ask',
      autoApprovalEligible: false,
    });
    const expectedNames = new Set(BUILT_IN_TOOL_DESCRIPTORS.map((d) => d.capabilityId));
    expect(actualNames).toEqual(expectedNames);
    for (const tool of tools) {
      expect(() => assertPortableToolSchema(tool.inputSchema, tool.providerName)).not.toThrow();
    }
  });
});

type Scenario = {
  deviceAccess?: Partial<Record<DevicePermissionScope, SystemPermissionState>>;
  jsSandbox?: JsSandbox;
  paintingModel?: ConfiguredPaintingModel | null;
  supportsToolCalling?: boolean;
  voice?: SystemCapabilitySourceDependencies['voice'];
  resolveServiceIdentity?: SystemCapabilitySourceDependencies['webSearch']['resolveServiceIdentity'];
  webSearchProviders?: { fetchUrls?: boolean; searchKeywords?: boolean };
  workspaceFolderId?: string;
};

async function resolve(
  scenario: Scenario,
  options: {
    askUser?: AskUserQuestion;
    platform?: string;
    ssh?: SystemCapabilityServices['ssh'];
    mcpManagement?: SystemCapabilityServices['mcpManagement'];
    sessionId?: string;
    documentParserMode?: DocumentParserMode;
    acceptsImages?: boolean;
    resources?: TurnToolResources;
    agentConfiguration?: SystemCapabilityServices['agentConfiguration'];
    projects?: SystemCapabilityServices['projects'];
    desktopDispatch?: SystemCapabilityServices['desktopDispatch'];
  } = {},
): Promise<readonly RuntimeTool[]> {
  const source = createSystemCapabilitySource(
    { ...SERVICES, ...options },
    {
      ...dependencies(scenario),
      platform: options.platform ?? 'ios',
    },
  );
  return source.getTools({
    sessionId: options.sessionId,
    acceptsImages: options.acceptsImages ?? true,
    askUser: options.askUser ?? noAskUser,
    documentParserMode: options.documentParserMode ?? 'builtin',
    model: MODEL,
    resources: options.resources ?? TURN_RESOURCES,
    workspaceFolderId: scenario.workspaceFolderId,
  });
}

// Every test supplies the full painting/webSearch overrides below, so these
// services only satisfy the required parameter; the overrides win.
const SERVICES: SystemCapabilityServices = {
  ai: { generateImage: jest.fn() },
  model: { getById: jest.fn() },
  preference: { get: jest.fn() },
  webSearch: { fetchUrls: jest.fn(), searchKeywords: jest.fn() },
  trash: { entries: { list: jest.fn() }, restore: jest.fn() },
} as unknown as SystemCapabilityServices;

function dependencies(scenario: Scenario): Partial<SystemCapabilitySourceDependencies> {
  return {
    devicePermissions: {
      getStatuses: async (scopes) =>
        Object.fromEntries(
          scopes.map((scope) => {
            const state = scenario.deviceAccess?.[scope] ?? 'denied';
            return [scope, { state, canAskAgain: state === 'undetermined' }];
          }),
        ),
      request: async () => ({}),
    },
    painting: {
      ai: { generateImage: jest.fn() },
      files: {
        createInternalEntry: jest.fn(),
        discard: jest.fn(),
        readDataUrl: jest.fn(),
        resolve: jest.fn(),
      },
      preference: {
        get: jest.fn(async () =>
          scenario.paintingModel ? scenario.paintingModel.uniqueModelId : null,
        ),
      },
      models: {
        getById: async () => scenario.paintingModel?.model ?? null,
      },
    } as unknown as SystemCapabilitySourceDependencies['painting'],
    preference: {
      get: jest.fn(async (key: string) => {
        if (key === 'chat.web_search.default_search_keywords_provider') {
          return scenario.webSearchProviders?.searchKeywords ? 'tavily' : null;
        }
        if (key === 'chat.web_search.default_fetch_urls_provider') {
          return scenario.webSearchProviders?.fetchUrls ? 'jina' : null;
        }
        return null;
      }),
    } as unknown as SystemCapabilitySourceDependencies['preference'],
    jsSandbox: scenario.jsSandbox ?? null,
    supportsToolCalling: async () => scenario.supportsToolCalling ?? true,
    voice: scenario.voice,
    webSearch: {
      fetchUrls: jest.fn(),
      searchKeywords: jest.fn(),
      resolveServiceIdentity: scenario.resolveServiceIdentity,
    },
  };
}

function paintingModel(): ConfiguredPaintingModel {
  const uniqueModelId = createUniqueModelId('openai', 'gpt-image-1');
  return {
    uniqueModelId,
    model: {
      id: uniqueModelId,
      providerId: 'openai',
      modelId: 'gpt-image-1',
      name: 'Image',
      capabilities: ['image-generation'],
      imageGeneration: { modes: { generate: { supports: {} } } },
      supportsStreaming: false,
      isEnabled: true,
      isHidden: false,
    },
  };
}

function capabilityIds(tools: readonly RuntimeTool[]): string[] {
  return tools.flatMap((tool) => (tool.ref.source === 'builtin' ? [tool.ref.capabilityId] : []));
}

function approvalOf(tools: readonly RuntimeTool[], capabilityId: string) {
  return tools.find((tool) => tool.providerName === capabilityId)?.approval;
}
