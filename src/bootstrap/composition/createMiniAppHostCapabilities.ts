/**
 * Bootstrap adapter wiring existing mobile AI, device, web, file-library, and MCP
 * capabilities into `MiniAppHostCapabilityRunner` without coupling `backend/services`
 * to concrete `backend/ai` implementations.
 */

import { Platform } from 'react-native';

import type { TurnToolResources } from '@/backend/ai/agent/resources/managedFileResolver';
import { managedFileResolver } from '@/backend/ai/agent/resources/managedFileResolver';
import type { RuntimeTool } from '@/backend/ai/agent/runtime';
import {
  createCalendarTools,
  createHealthTools,
  createLocationTools,
  createReminderTools,
  type DevicePermissionReader,
} from '@/backend/ai/agent/tools/device';
import { createFileLibraryTools } from '@/backend/ai/agent/tools/fileLibraryTools';
import {
  createGenerateImageTool,
  resolveConfiguredPaintingModel,
  type PaintingToolDependencies,
} from '@/backend/ai/agent/tools/painting';
import { createWebTools, type WebSearchToolDependencies } from '@/backend/ai/agent/tools/web';
import { WorkspaceFileAccess } from '@/backend/ai/agent/tools/workspaceFileAccess';
import type { McpExecutableToolDescriptor, McpRuntimeToolSelection } from '@/backend/ai/mcp';
import type { MiniAppHostCapabilityExecutor } from '@/backend/services/miniApp';
import type { TranslationModule } from '@/shared/contracts/translation';
import type { FileEntryId } from '@/shared/data/types/file';
import type { McpServer } from '@/shared/data/types/mcpServer';
import {
  MiniAppError,
  type MiniAppHostCapabilityCategory,
  type MiniAppHostCapabilitySummary,
  type MiniAppHostMcpToolSummary,
} from '@/shared/miniApp';
import type { AppLanguage } from '@/shared/utils/languages';

const READ_ONLY_LIBRARY_TOOL_IDS = new Set([
  'library_search_files',
  'library_list_folders',
  'library_read_file',
]);

function createEphemeralResources(): TurnToolResources {
  const fileEntryIds = new Set<string>();
  const draftFileEntryIds = new Set<string>();
  return {
    availableFiles: new Map(),
    draftFileEntryIds,
    fileEntryIds,
    grantFile: (fileEntryId: FileEntryId) => {
      fileEntryIds.add(fileEntryId);
    },
  };
}

function categoryForToolId(id: string): MiniAppHostCapabilityCategory {
  if (id === 'web_search' || id === 'web_fetch') return 'web';
  if (id === 'translate' || id === 'generate_image') return 'ai';
  if (id.startsWith('library_')) return 'library';
  return 'device';
}

export type CreateMiniAppHostCapabilityExecutorDeps = {
  platform?: string;
  devicePermissions: DevicePermissionReader;
  webSearch: WebSearchToolDependencies['webSearch'];
  translation?: () => Pick<TranslationModule, 'translate'>;
  painting?: PaintingToolDependencies;
  mcp?: {
    listServers(): Promise<{ items: McpServer[] }>;
    listExecutableToolDescriptors(
      serverId: string,
      onUnavailable?: (warning: string) => void,
      signal?: AbortSignal,
    ): Promise<McpExecutableToolDescriptor[]>;
    createRuntimeTools(selections: readonly McpRuntimeToolSelection[]): RuntimeTool[];
  };
  locale: () => AppLanguage;
};

export function createMiniAppHostCapabilityExecutor(
  deps: CreateMiniAppHostCapabilityExecutorDeps,
): MiniAppHostCapabilityExecutor {
  const platform = deps.platform ?? Platform.OS;

  function buildAllowedBuiltInTools(
    resources: TurnToolResources,
    paintingModel: Awaited<ReturnType<typeof resolveConfiguredPaintingModel>> | null,
  ): Map<string, RuntimeTool> {
    const deviceDeps = { devicePermissions: deps.devicePermissions };
    const isIos = platform === 'ios';
    const fileAccess = new WorkspaceFileAccess(null, resources);

    const tools: RuntimeTool[] = [
      ...createCalendarTools(deviceDeps),
      ...createLocationTools(deviceDeps),
      ...(isIos ? createReminderTools(deviceDeps) : []),
      ...(isIos ? createHealthTools(deviceDeps) : []),
      ...createWebTools({ webSearch: deps.webSearch }),
      ...createFileLibraryTools(fileAccess, managedFileResolver, 'builtin').filter(
        (tool) =>
          tool.ref.source === 'builtin' && READ_ONLY_LIBRARY_TOOL_IDS.has(tool.ref.capabilityId),
      ),
      ...(deps.painting && paintingModel
        ? [createGenerateImageTool(deps.painting, paintingModel, resources)]
        : []),
    ];

    return new Map(
      tools.flatMap((tool) =>
        tool.ref.source === 'builtin' ? [[tool.ref.capabilityId, tool] as const] : [],
      ),
    );
  }

  return {
    async getCapabilities(): Promise<MiniAppHostCapabilitySummary[]> {
      const resources = createEphemeralResources();
      const paintingModel = deps.painting
        ? await resolveConfiguredPaintingModel(deps.painting).catch(() => null)
        : null;
      const tools = buildAllowedBuiltInTools(resources, paintingModel);

      const summaries: MiniAppHostCapabilitySummary[] = [];
      for (const [id, tool] of tools) {
        summaries.push({
          id,
          category: categoryForToolId(id),
          description: tool.description,
          inputSchema: tool.inputSchema as Record<string, unknown>,
        });
      }

      if (deps.translation) {
        summaries.push({
          id: 'translate',
          category: 'ai',
          description: 'Translate text into the target language using the configured model.',
          inputSchema: {
            type: 'object',
            properties: {
              text: { type: 'string' },
              language: {
                type: 'string',
                description: 'Optional BCP-47 locale (defaults to app locale).',
              },
            },
            required: ['text'],
          },
        });
      }

      return summaries;
    },

    async invoke(capabilityId, args, signal) {
      if (capabilityId === 'translate') {
        if (!deps.translation) {
          throw new MiniAppError('Unavailable', 'Translation service is unavailable.');
        }
        const text = typeof args.text === 'string' ? args.text : '';
        if (!text.trim()) {
          throw new MiniAppError('InvalidArgument', 'translate requires a non-empty text string.');
        }
        const language = (
          typeof args.language === 'string' && args.language.trim()
            ? args.language.trim()
            : deps.locale()
        ) as AppLanguage;
        const translated = await deps.translation().translate({ text, language }, { signal });
        return { text: translated, language };
      }

      const resources = createEphemeralResources();
      const paintingModel =
        capabilityId === 'generate_image' && deps.painting
          ? await resolveConfiguredPaintingModel(deps.painting).catch(() => null)
          : null;
      const tool = buildAllowedBuiltInTools(resources, paintingModel).get(capabilityId);
      if (!tool) {
        throw new MiniAppError(
          'Unavailable',
          `Host capability "${capabilityId}" is not available.`,
        );
      }

      const result = await tool.execute({
        toolCallId: `miniapp_${Date.now()}`,
        turnId: 'miniapp',
        input: args as never,
        signal,
      });
      if (capabilityId === 'generate_image' && deps.painting && result.artifacts.length > 0) {
        const firstEntryId = result.artifacts[0]?.ref.fileEntryId;
        if (firstEntryId) {
          const resolvedFile = await deps.painting.files
            .resolve(firstEntryId as FileEntryId)
            .catch(() => null);
          const dataUrl = resolvedFile
            ? await deps.painting.files
                .readDataUrl(resolvedFile.uri, resolvedFile.entry.mediaType, signal)
                .catch(() => null)
            : null;
          return {
            result: result.value,
            ...(dataUrl ? { dataUrl } : {}),
          };
        }
      }
      return result.value;
    },

    async listMcpTools(signal): Promise<MiniAppHostMcpToolSummary[]> {
      if (!deps.mcp) return [];
      const mcp = deps.mcp;
      const { items: servers } = await mcp.listServers();
      const enabled = servers.filter((server) => server.isEnabled);
      const lists = await Promise.all(
        enabled.map(async (server) => {
          try {
            const descriptors = await mcp.listExecutableToolDescriptors(
              server.id,
              undefined,
              signal,
            );
            return descriptors.map(
              (descriptor): MiniAppHostMcpToolSummary => ({
                serverId: server.id,
                serverName: server.name,
                ...(descriptor.pluginId ? { pluginId: descriptor.pluginId } : {}),
                toolName: descriptor.rawToolName,
                displayName: descriptor.displayName,
                description: descriptor.description,
                inputSchema: descriptor.inputSchema,
              }),
            );
          } catch {
            return [];
          }
        }),
      );
      return lists.flat();
    },

    async callMcpTool(input, signal) {
      if (!deps.mcp) {
        throw new MiniAppError('Unavailable', 'MCP runtime is unavailable.');
      }
      const mcp = deps.mcp;
      const { items: servers } = await mcp.listServers();
      const server = servers.find((item) => item.id === input.serverId && item.isEnabled);
      if (!server) {
        throw new MiniAppError('Unavailable', 'Requested MCP server is not enabled.');
      }
      const descriptors = await mcp.listExecutableToolDescriptors(server.id, undefined, signal);
      const descriptor = descriptors.find((item) => item.rawToolName === input.toolName);
      if (!descriptor) {
        throw new MiniAppError('Unavailable', `MCP tool "${input.toolName}" was not found.`);
      }
      const [runtimeTool] = mcp.createRuntimeTools([{ descriptor, approval: 'ask' }]);
      if (!runtimeTool) {
        throw new MiniAppError('Unavailable', `MCP tool "${input.toolName}" is unavailable.`);
      }
      const result = await runtimeTool.execute({
        toolCallId: `miniapp_mcp_${Date.now()}`,
        turnId: 'miniapp',
        input: (input.args ?? {}) as never,
        signal,
      });
      return result.value;
    },
  };
}
