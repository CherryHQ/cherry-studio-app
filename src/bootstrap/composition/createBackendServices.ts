import { getLocales } from 'expo-localization';

import type { MobileAgentHost } from '@/backend/ai/agent/host/MobileAgentHost';
import type { AiService } from '@/backend/ai/AiService';
import type { McpRuntimeService } from '@/backend/ai/mcp';
import type { CacheService } from '@/backend/data/CacheService';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import {
  configureFileOcrEngine,
  configureFileOcrLanguage,
} from '@/backend/services/file/fileTextExtraction';
import type { JobRuntime } from '@/backend/services/jobs/JobRuntime';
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
  const infrastructurePorts = {
    get agent() {
      return infrastructure.agent;
    },
    get ai() {
      return infrastructure.ai;
    },
    get devicePermissions() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- defer native permissions until needed
      const permissions: typeof import('@/backend/services/permissions') = require('@/backend/services/permissions');
      return permissions.devicePermissions;
    },
    get fileContent() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- only file consumers need these modules
      const files: typeof import('@/backend/services/file/fileContent') = require('@/backend/services/file/fileContent');
      return files.fileContent;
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
  };
  return Object.defineProperties(
    infrastructurePorts,
    Object.getOwnPropertyDescriptors(data),
  ) as typeof infrastructurePorts & typeof data;
}
