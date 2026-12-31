import * as z from 'zod';

import type { SystemModelSupportFilter } from '@/backend/data/api/handlers/models';
import type { PreferenceService } from '@/backend/data/preference';
import type { AgentService } from '@/backend/data/services/agent';
import type { AgentSessionService } from '@/backend/data/services/agentSession';
import type { AgentSessionMessageService } from '@/backend/data/services/agentSessionMessage';
import type { AiUsageRecordService } from '@/backend/data/services/aiUsageRecord';
import type { ContentSearchService } from '@/backend/data/services/contentSearch';
import type { FileLibraryService } from '@/backend/data/services/fileLibrary';
import type { ModelService } from '@/backend/data/services/model';
import type { ProviderService } from '@/backend/data/services/provider';
import type { ServiceSetup } from '@/backend/services/serviceSetup';
import type { TrashRuntime } from '@/backend/services/trash';
import { AgentProtocolError } from '@/shared/contracts/agent';
import type { CloudAutoPolicyPort } from '@/shared/contracts/cloud';
import type { DiagnosticsModule } from '@/shared/contracts/diagnostics';
import type { ProviderSetupStatus } from '@/shared/contracts/providers';
import { getActiveProfile } from '@/shared/data/activeProfile';
import { ErrorCode, isDataApiError } from '@/shared/data/api/errors';
import {
  BUILT_IN_TOOL_CATALOG,
  type BuiltInToolCapabilityId,
} from '@/shared/data/builtInTools/catalog';
import type { LanguageVarious } from '@/shared/data/preference';
import type { UniqueModelId } from '@/shared/data/types/model';

import type { MobileAgentHost } from '../../host/MobileAgentHost';
import {
  createCallErrorToolResult,
  RuntimeJsonValueSchema,
  type RuntimeTool,
  type RuntimeToolCall,
} from '../../runtime';
import { toolValidationError, toRuntimeInputSchema } from '../runtimeToolSchema';

export type ApplicationToolServices = {
  agents: Pick<AgentService, 'getById' | 'update'>;
  sessions: Pick<AgentSessionService, 'listForTools' | 'setModel'>;
  messages: Pick<AgentSessionMessageService, 'listByCursor'>;
  search: Pick<ContentSearchService, 'searchVisible'>;
  files: Pick<FileLibraryService, 'folder' | 'bindWorkspace'>;
  support: SystemModelSupportFilter;
  serviceSetup?: Pick<ServiceSetup, 'plan' | 'receipt'>;
  providerStatus: (id: string) => Promise<ProviderSetupStatus>;
  models: Pick<ModelService, 'list'>;
  providers: Pick<ProviderService, 'list'>;
  cloud: Pick<CloudAutoPolicyPort, 'getState'>;
  usage: Pick<AiUsageRecordService, 'summary'>;
  preference: Pick<PreferenceService, 'getCommitted' | 'setIfUnchanged'>;
  language: () => LanguageVarious;
  restore: TrashRuntime['restore'];
  host: Pick<MobileAgentHost, 'renameSessionsForTool' | 'trashSessionForTool'>;
  diagnostics: Pick<DiagnosticsModule, 'createSession'>;
};

export type ApplicationContext = {
  services: ApplicationToolServices;
  sessionId: string;
  agentId: string;
  model: UniqueModelId;
  modelSource?: 'turn' | 'session' | 'agent';
  workspaceFolderId: string | null;
};

export const identifier = z.string().trim().min(1);
export const page = { limit: z.int().min(1).max(20).optional(), cursor: identifier.optional() };
export const current = (id: string | undefined, bound: string) =>
  !id || id === 'current' ? bound : id;

export class ApplicationToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function conflict(): never {
  throw new ApplicationToolError(
    'conflict',
    'The target changed. Inspect its current state before proposing another change.',
  );
}

function failure(code: string, message: string) {
  return createCallErrorToolResult({ code, message, retryable: false, origin: 'tool' });
}

export function appTool<T>(
  name: BuiltInToolCapabilityId,
  description: string,
  schema: z.ZodType<T>,
  run: (
    input: T,
    signal: AbortSignal,
    approvedRange: RuntimeToolCall['approvedRange'],
  ) => Promise<object>,
  options: {
    confirm?: (input: T) => boolean;
    preview?: (input: T) => Promise<object>;
  } = {},
): RuntimeTool {
  const profile = getActiveProfile().id;
  return {
    ref: { source: 'builtin', capabilityId: name },
    providerName: name,
    displayName: name,
    description,
    approval: BUILT_IN_TOOL_CATALOG[name].defaultApproval,
    deferred: true,
    inputSchema: toRuntimeInputSchema(schema, 'input'),
    executionSettingsKey: profile,
    requiresApproval:
      options.confirm &&
      ((value) => {
        const input = schema.safeParse(value);
        return !input.success || !!options.confirm?.(input.data);
      }),
    prepareApproval:
      options.preview &&
      (async (value) => {
        const input = schema.safeParse(value);
        if (!input.success || getActiveProfile().id !== profile) return null;
        try {
          return RuntimeJsonValueSchema.parse(await options.preview!(input.data));
        } catch {
          return null;
        }
      }),
    async execute({ input, signal, approvedRange }) {
      signal.throwIfAborted();
      if (getActiveProfile().id !== profile)
        return failure('profile_changed', 'Data profile changed.');
      const parsed = schema.safeParse(input);
      if (!parsed.success) return failure('invalid_input', toolValidationError(parsed.error));
      try {
        const value = RuntimeJsonValueSchema.parse(await run(parsed.data, signal, approvedRange));
        return { value, artifacts: [] };
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof ApplicationToolError) return failure(error.code, error.message);
        if (error instanceof AgentProtocolError) {
          if (error.view.code === 'SESSION_BUSY')
            return failure(
              'session_busy',
              'The session has unfinished work. Wait for it to finish.',
            );
          if (error.view.code === 'MESSAGE_CONFLICT')
            return failure('conflict', 'The session changed. Inspect it again.');
          if (error.view.code === 'SESSION_NOT_FOUND')
            return failure('not_found', 'No active session matches the selected ID.');
        }
        if (isDataApiError(error)) {
          if (error.code === ErrorCode.CONFLICT)
            return failure(
              'conflict',
              'State changed. Read the target again before making changes.',
            );
          if (error.code === ErrorCode.NOT_FOUND)
            return failure('not_found', 'No visible target. Check the selected scope and id.');
          if (
            error.code === ErrorCode.INVALID_OPERATION ||
            error.code === ErrorCode.VALIDATION_ERROR
          )
            return failure(
              'unavailable',
              'This operation or selection is not allowed. Check the current target and configuration.',
            );
        }
        return failure(
          'operation_unconfirmed',
          'Could not confirm the result. Inspect saved state before retrying a change.',
        );
      }
    },
  };
}
