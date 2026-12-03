import { getLocales } from 'expo-localization';

import type { MobileAgentHost } from '@/backend/ai/agent/host/MobileAgentHost';
import type { AiService } from '@/backend/ai/AiService';
import type { McpRuntimeService } from '@/backend/ai/mcp';
import type { CacheService } from '@/backend/data/CacheService';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import { fileContent } from '@/backend/services/file/fileContent';
import {
  configureFileOcrEngine,
  configureFileOcrLanguage,
} from '@/backend/services/file/fileTextExtraction';
import type { JobRuntime } from '@/backend/services/jobs/JobRuntime';
import { devicePermissions } from '@/backend/services/permissions';
import type { WebSearchService } from '@/backend/services/webSearch/WebSearchService';
import { resolveAppLanguage } from '@/shared/utils/languages';

import { createDataServices } from './createDataServices';

export type BackendServices = ReturnType<typeof createBackendServices>;

/**
 * Services the host owns. Workflow properties may resolve lazily through the host
 * container; only data service composition needs cache and preferences up front.
 */
export type BackendInfrastructure = {
  agent: MobileAgentHost;
  ai: AiService;
  cache: CacheService;
  jobRuntime: JobRuntime;
  mcpRuntime: McpRuntimeService;
  preference: PreferenceService;
  webSearch: WebSearchService;
};

export function createBackendServices(infrastructure: BackendInfrastructure) {
  const { cache, preference } = infrastructure;
  const data = createDataServices({ cache, preference });
  configureFileOcrEngine(() => preference.readCached('file.ocr.engine'));
  configureFileOcrLanguage(() =>
    resolveAppLanguage(
      preference.readCached('app.language'),
      getLocales().map((locale) => locale.languageTag),
    ),
  );
  // Putting these accessors in an object spread would invoke them under Babel's loose transform.
  return Object.assign(
    {
      get agent() {
        return infrastructure.agent;
      },
      get ai() {
        return infrastructure.ai;
      },
      // Module singletons, exposed through getters so unused modules stay unevaluated on cold start.
      get devicePermissions() {
        return devicePermissions;
      },
      get fileContent() {
        return fileContent;
      },
      get jobRuntime() {
        return infrastructure.jobRuntime;
      },
      get mcpRuntime() {
        return infrastructure.mcpRuntime;
      },
      get webSearch() {
        return infrastructure.webSearch;
      },
    },
    data,
  );
}
