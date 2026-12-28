import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  type LintDiagnostic,
  lintFilesInWaves,
  lintSingleFile,
  runOxlintBatch,
} from '../oxlint/testHarness';

const forbiddenDependencyCases: ReadonlyArray<readonly [string, string]> = [
  [
    'src/bootstrap/composition/workflows/index.ts',
    "function createBackend() { deferModule(() => { const ui: typeof import('@/frontend/data') = require('@/frontend/data'); }); }",
  ],
  ['src/frontend/utils/probe.ts', "import '@/backend/data/services/model';"],
  ['src/frontend/utils/probe.ts', "import '../../backend/data/services/model';"],
  ['src/frontend/utils/probe.ts', "export * from '../../backend/data/services/model';"],
  ['src/frontend/utils/probe.ts', "void import('../../backend/data/services/model');"],
  ['src/frontend/utils/probe.ts', "require('../../backend/data/services/model');"],
  ['src/backend/data/probe.ts', "import '../services/models';"],
  [
    'src/bootstrap/composition/probe.ts',
    "import '@/backend/ai/agent/diagnostics/createDiagnosticAgent';",
  ],
  ['src/backend/ai/agent/host/probe.ts', "import '../diagnostics/diagnosticAgentDefinition';"],
  [
    'src/bootstrap/composition/probe.ts',
    "import definition from '@/backend/ai/agent/diagnostics/diagnosticAgent.json';",
  ],
  ['src/frontend/features/chat/probe.ts', "import '../plugin';"],
  ['src/frontend/features/chat/probe.ts', "import type { PluginListScreen } from '../plugin';"],
  ['src/frontend/hooks/probe.ts', "import '../features/plugin';"],
  ['src/frontend/features/chat/probe.ts', "import '@/frontend/data/DataApiProvider';"],
  ['src/frontend/hooks/probe.ts', "import '../data/DataApiProvider';"],
  ['src/frontend/hooks/probe.ts', "import '../data/BackendProvider';"],
  ['src/frontend/hooks/probe.ts', "void import('@/frontend/data/DataApiProvider');"],
  [
    'src/frontend/features/settings/probe.ts',
    "import '@/frontend/components/ModelPicker/utils/modelPickerBadges';",
  ],
  [
    'src/frontend/components/Avatar/probe.ts',
    "import '../ModelPicker/components/ModelPickerBadge';",
  ],
  [
    'src/frontend/hooks/probe.ts',
    "require('@/frontend/components/ModelPicker/hooks/useModelPickerData');",
  ],
  [
    'src/frontend/features/agents/probe.ts',
    "import '@/frontend/components/AgentEditor/hooks/useAgentAutoSave';",
  ],
  [
    'src/frontend/appShell/header/probe.ts',
    "import '@/frontend/components/AgentEditor/components/AgentToolsSection';",
  ],
  [
    'src/frontend/appShell/sidebar/probe.ts',
    "import '@/frontend/appShell/navigationShell/manifest';",
  ],
  ['src/frontend/features/more/probe.ts', "import '@/frontend/appShell/navigationShell/dockTabs';"],
  ['src/app/probe.ts', "import '@/frontend/appShell/navigationShell/FloatingNavDock';"],
  ['src/bootstrap/runtime/probe.ts', "import '@/frontend/appShell/navigationShell/manifest';"],
  ['src/shared/utils/probe.ts', "import '../../frontend/data';"],
  ['src/shared/miniApp/probe.ts', "import 'react-native';"],
  ['src/shared/featureGuide/probe.ts', "import 'react';"],
  ['src/shared/featureGuide/probe.ts', "import 'react-native';"],
  [
    'src/frontend/features/chat/probe.ts',
    "import '@/frontend/appShell/featureGuide/guideTargetRegistry';",
  ],
  ['src/shared/data/probe.ts', "import 'react-native';"],
  ['src/shared/utils/probe.ts', "import 'expo-file-system';"],
  ['src/frontend/utils/probe.ts', "import 'ai';"],
  ['src/frontend/utils/probe.ts', "import '@earendil-works/pi-ai';"],
  ['src/frontend/utils/probe.ts', "import 'drizzle-orm';"],
  ['src/frontend/utils/probe.ts', "import 'expo-sqlite';"],
  ['src/bootstrap/profile/probe.ts', "import '@/app/search';"],
  ['src/bootstrap/profile/probe.ts', "require('../preboot/webCrypto');"],
  ['packages/universal/src/utils/probe.ts', "import '../../../../src/frontend/data';"],
];

const packageBoundaryTargets: ReadonlyArray<readonly [string, string]> = [
  ['src/frontend/utils/probe.ts', 'ai'],
  ['src/frontend/features/chat/probe.ts', '@ai-sdk/openai'],
  ['src/frontend/hooks/probe.ts', '@earendil-works/pi-ai/api/openai-completions'],
  ['src/frontend/utils/probe.ts', '@cherrystudio/ai-core/provider'],
  ['src/frontend/utils/probe.ts', '@cherrystudio/ai-sdk-provider'],
  ['src/frontend/utils/probe.ts', '@cherrystudio/ai-runtime/provider'],
  ['src/frontend/utils/probe.ts', '@cherrystudio/ai-runtime/utils'],
  ['src/frontend/utils/probe.ts', 'drizzle-orm/sqlite-core'],
  ['src/frontend/utils/probe.ts', 'expo-sqlite'],
  ['src/app/probe.ts', 'ai'],
  ['src/app/probe.ts', '@cherrystudio/ai-runtime/provider'],
  ['src/app/probe.ts', '@earendil-works/pi-ai'],
  ['src/app/probe.ts', 'drizzle-orm/sqlite-core'],
  ['src/app/probe.ts', 'expo-sqlite'],
  ['src/shared/backgroundActivity/probe.ts', 'react'],
  ['src/shared/core/logger/probe.ts', 'react-native'],
  ['src/shared/data/probe.ts', 'react-native'],
  ['src/shared/notifications/probe.ts', 'expo-notifications'],
  ['src/shared/utils/probe.ts', 'expo/fetch'],
  ['src/backend/services/models/probe.ts', '@earendil-works/pi-ai'],
  ['src/backend/services/models/executor.ts', 'ai'],
  ['src/backend/services/enterprise/executor.ts', '@ai-sdk/openai'],
  ['src/backend/data/services/executor.ts', '@cherrystudio/ai-core'],
  ['src/backend/services/models/client.ts', '../http/createHttpClient'],
  ['src/backend/services/client.ts', './http/HttpClient'],
  ['src/backend/ai/mcp/client.ts', '@/backend/services/http/HttpError'],
  ['src/bootstrap/composition/client.ts', '@/backend/services/http/mapAxiosError'],
  ['src/backend/ai/agent/runtime/probe.ts', 'react'],
  ['src/backend/ai/agent/runtime/pi/probe.ts', 'expo-file-system'],
  ['packages/universal/src/utils/probe.ts', '@expo/vector-icons'],
];

const packageLoadForms = (moduleId: string): string[] => [
  `import '${moduleId}';`,
  `void import('${moduleId}');`,
  `require('${moduleId}');`,
  `void import(\`${moduleId}\`);`,
  `require(\`${moduleId}\`);`,
];

const permittedDependencyCases: ReadonlyArray<readonly [string, string]> = [
  [
    'src/backend/services/models/client.ts',
    "import { createHttpClient } from '@/backend/services/http';",
  ],
  [
    'src/backend/services/models/client.ts',
    "import type { ModelListResult } from '@cherrystudio/ai-runtime/provider';",
  ],
  [
    'src/backend/services/http/createFetchBridge.ts',
    "import { createHttpClient } from './createHttpClient';",
  ],
  [
    'src/backend/services/models/__tests__/client.test.ts',
    "import { HttpError } from '../../http/HttpError';",
  ],
  [
    'src/frontend/utils/probe.ts',
    "import { formatApiHost } from '@cherrystudio/universal/utils/url';",
  ],
  ['src/frontend/utils/probe.ts', "import '@cherrystudio/universal/ai/reasoning';"],
  ['src/frontend/features/chat/probe.ts', "import './components/ChatInput/ChatInput';"],
  ['src/frontend/features/chat/probe.ts', "import '@/frontend/hooks/plugin';"],
  [
    'src/frontend/features/agents/probe.ts',
    "import { AgentEditor } from '@/frontend/components/AgentEditor';",
  ],
  ['src/frontend/components/AgentEditor/hooks/probe.ts', "import '../utils/agentForm';"],
  ['src/frontend/features/plugin/probe.ts', "import '@/frontend/components/PluginIcon';"],
  ['src/frontend/features/chat/probe.ts', "import { useApiClient } from '@/frontend/data';"],
  ['src/frontend/data/hooks/probe.ts', "import '../DataApiProvider';"],
  [
    'src/frontend/hooks/__tests__/probe.test.tsx',
    "import { DataApiProvider } from '@/frontend/data/DataApiProvider';",
  ],
  [
    'src/bootstrap/runtime/probe.ts',
    "import { DataApiProvider } from '@/frontend/data/DataApiProvider';",
  ],
  [
    'src/frontend/features/settings/probe.ts',
    "import { ModelPickerDrawer } from '@/frontend/components/ModelPicker';",
  ],
  [
    'src/frontend/features/settings/probe.ts',
    "import { ModelPickerBadge, getModelPickerBadges } from '@/frontend/components/ModelPicker/badges';",
  ],
  [
    'src/frontend/components/ModelPicker/components/probe.ts',
    "import '../utils/modelPickerBadges';",
  ],
  [
    'src/app/probe.ts',
    "import { FloatingNavDock, useNavigationShell } from '@/frontend/appShell/navigationShell';",
  ],
  [
    'src/frontend/appShell/sidebar/probe.ts',
    "import { NAV_ROUTE_MANIFEST, useOptionalNavigationShell } from '@/frontend/appShell/navigationShell/state';",
  ],
  [
    'src/bootstrap/runtime/probe.ts',
    "import { NAV_ROUTE_MANIFEST } from '@/frontend/appShell/navigationShell/state';",
  ],
  ['src/frontend/appShell/navigationShell/probe.ts', "import './navRouteManifest';"],
  [
    'src/frontend/features/chat/probe.ts',
    "import '@/frontend/components/Composer/utils/composerAttachments';",
  ],
  ['src/frontend/utils/probe.ts', "import '@/shared/utils/providerEndpoints';"],
  ['src/frontend/utils/probe.ts', "void import('react-native');"],
  ['src/frontend/utils/probe.ts', "require('@/assets/icon.png');"],
  ['src/frontend/utils/probe.ts', 'void import(`@cherrystudio/universal/ai/reasoning`);'],
  ['src/frontend/utils/probe.ts', 'require(`@cherrystudio/universal/ai/reasoning`);'],
  ['src/backend/ai/generation/probe.ts', "void import('ai');"],
  ['src/bootstrap/composition/probe.ts', "import '@/backend/ai/agent/diagnostics';"],
  ['src/backend/ai/agent/diagnostics/probe.ts', "import './diagnosticAgentDefinition';"],
  [
    'src/backend/ai/agent/runtime/pi/probe.ts',
    "void import('@earendil-works/pi-ai/api/openai-completions');",
  ],
  [
    'src/backend/core/application/serviceRegistry/index.ts',
    "import '@/backend/ai/agent/runtime/pi/PiRuntimeService';",
  ],
  [
    'src/backend/core/application/serviceRegistry/index.ts',
    "void import('@earendil-works/pi-ai');",
  ],
  ['src/backend/ai/agent/runtime/pi/piModelResolver.ts', "import '@/backend/data/services/model';"],
  ['src/backend/ai/agent/runtime/pi/piModelResolver.ts', "void import('expo/fetch');"],
  ['src/bootstrap/profile/probe.ts', "import '../runtime/diagnosticContext';"],
];

// The suggested replacement depends on where the request originates.
const httpCases = [
  ['src/app/probe.tsx', 'fetch(url)', 'useBackendModule'],
  ['src/frontend/features/chat/network.ts', 'const send = window["fetch"];', 'useBackendModule'],
  ['src/frontend/hooks/remote.ts', 'const { fetch: send } = globalThis;', 'useBackendModule'],
  ['src/shared/utils/remote.ts', 'new XMLHttpRequest()', 'owning backend service'],
  ['src/backend/data/services/remote.ts', 'global.fetch(url)', 'owning backend service'],
  ['src/backend/ai/agent/runtime/pi/remote.ts', 'fetch(url)', 'injected transport'],
  ['src/backend/services/cloud/client.ts', 'globalThis.fetch(url)', 'createHttpClient'],
  [
    'src/backend/services/cloud/client.ts',
    "import { fetch as send } from 'expo/fetch';",
    'createFetchBridge',
  ],
  ['src/backend/services/cloud/CloudRuntime.ts', "import axios from 'axios';", 'createHttpClient'],
  [
    'src/backend/services/cloud/CloudRuntime.ts',
    "import { fetch as send } from 'expo/fetch';",
    null,
  ],
  [
    'src/backend/ai/generation/providerConfig.ts',
    'const send = runtime.fetch ?? globalThis.fetch;',
    null,
  ],
  ['src/backend/ai/generation/providerConfig.ts', "void import('expo/fetch')", 'createHttpClient'],
  ['src/backend/services/http/httpFetch.ts', "import 'expo/fetch'; import 'axios';", null],
  ['src/backend/services/providers/__tests__/http.test.ts', "import 'axios'; fetch(url);", null],
  [
    'src/backend/services/models/client.ts',
    'type Send = typeof globalThis.fetch; function run(fetch: Send) { return fetch(url); }',
    null,
  ],
  [
    'src/frontend/hooks/remote.ts',
    'function load(window: Client) { return window.fetch(url); }',
    null,
  ],
  [
    'src/backend/services/models/client.ts',
    "export { default } from 'axios/unsafe/core/Axios.js';",
    'createHttpClient',
  ],
  ...['axios', 'expo/fetch'].flatMap((id) =>
    packageLoadForms(id).map(
      (source) => ['src/backend/services/models/transport.ts', source, 'createHttpClient'] as const,
    ),
  ),
] as const;

const generationPrivacyCases: ReadonlyArray<readonly [string, string]> = [
  ['src/backend/ai/agent/runtime/probe.ts', "import '@/backend/ai/generation/providerConfig';"],
  [
    'src/backend/ai/agent/runtime/pi/probe.ts',
    "export { resolveProviderConfig } from '../../../generation/providerConfig';",
  ],
  [
    'src/backend/ai/agent/runtime/pi/piModelResolver.ts',
    "void import('../../../generation/providerConfig');",
  ],
  [
    'src/backend/ai/agent/runtime/pi/PiProviderAccountAdapter.ts',
    "require('@/backend/ai/generation/providerConfig');",
  ],
  [
    'src/backend/ai/agent/runtime/pi/__tests__/probe.test.ts',
    "import '../../../../generation/providerConfig';",
  ],
];

const enterpriseForbiddenTargets: ReadonlyArray<readonly [string, string]> = [
  ['src/backend/services/models/probe.ts', '@/backend/services/enterprise'],
  ['src/backend/services/models/probe.ts', '../enterprise'],
  ['src/backend/data/probe.ts', '../services/enterprise'],
  ['src/backend/core/probe.ts', '../services/enterprise'],
  ['src/backend/ai/generation/probe.ts', '../../services/enterprise'],
  ['src/backend/ai/agent/runtime/pi/probe.ts', '../../../../services/enterprise'],
  ['src/frontend/utils/probe.ts', '../../backend/services/enterprise'],
  ['src/shared/contracts/probe.ts', '../../backend/services/enterprise'],
];

const enterpriseLoadForms = (moduleId: string): string[] => [
  `import '${moduleId}';`,
  `export { EnterpriseSyncService } from '${moduleId}';`,
  `void import('${moduleId}');`,
  `require('${moduleId}');`,
];

const enterpriseAllowedCases: ReadonlyArray<readonly [string, string]> = [
  ['src/bootstrap/profile/installationAccount.ts', '@/backend/services/enterprise'],
  ['src/bootstrap/runtime/index.ts', '@/backend/services/enterprise'],
  ['src/backend/core/application/serviceRegistry/index.ts', '@/backend/services/enterprise'],
  ['src/backend/services/enterprise/sync/probe.ts', '../enterpriseApi'],
];

const assetForbiddenCases: ReadonlyArray<readonly [string, string]> = [
  ['src/app/probe.ts', "import icon from '../assets/icon.png';"],
  ['src/frontend/features/chat/probe.ts', "export { default as icon } from '../assets/icon.png';"],
  ['src/shared/utils/probe.ts', "export * from '../assets/icon.png';"],
  ['src/types/probe.ts', "void import('../../assets/icon.png');"],
  ['src/backend/ai/agent/runtime/pi/probe.ts', "require('../../assets/icon.png');"],
  ['src/frontend/utils/probe.ts', 'void import(`../../assets/icon.png`);'],
  ['src/frontend/utils/probe.ts', 'require(`../example/../assets/icon.png`);'],
];

const assetAllowedSources = [
  "import icon from '@/assets/icon.png';",
  "export { default as icon } from '@/assets/icon.png';",
  "void import('@/assets/icon.png');",
  "require('@/assets/icon.png');",
  "import './assets/icon.png';",
];

const schedulingForbiddenCases: ReadonlyArray<readonly [string, string]> = [
  ['src/frontend/features/chat/probe.ts', 'export const id = setTimeout(() => {}, 10);'],
  ['src/frontend/features/chat/probe.ts', 'export const id = setInterval(() => {}, 10);'],
  ['src/frontend/features/chat/probe.ts', 'export const id = requestAnimationFrame(() => {});'],
  ['src/app/probe.ts', 'export const id = setTimeout(() => {}, 10);'],
  ['src/frontend/features/chat/probe.ts', 'export const id = globalThis.setTimeout(() => {}, 10);'],
  [
    'src/frontend/features/chat/probe.ts',
    'export const id = window.requestAnimationFrame(() => {});',
  ],
  ['src/frontend/features/chat/probe.ts', 'export const sorted = [1, 2].toSorted();'],
];

const schedulingAllowedCases: ReadonlyArray<readonly [string, string]> = [
  ['src/frontend/hooks/probe.ts', 'export const id = setTimeout(() => {}, 10);'],
  ['src/frontend/utils/probe.ts', 'export const id = requestAnimationFrame(() => {});'],
  ['src/shared/utils/probe.ts', 'export const id = setTimeout(() => {}, 0);'],
  ['src/app/probe.ts', 'export const reversed = [1, 2].toReversed();'],
  [
    'src/frontend/features/chat/__tests__/probe.test.ts',
    'export const id = setTimeout(() => {}, 10);',
  ],
];

const pageEffectForbiddenCases: ReadonlyArray<readonly [string, string]> = [
  [
    'src/frontend/features/chat/probe.ts',
    "import { useEffect } from 'react'; export const ref = useEffect;",
  ],
  ['src/app/probe.ts', "import { useEffect } from 'react'; export const ref = useEffect;"],
  [
    'src/frontend/features/chat/probe.ts',
    "import React from 'react'; export const ref = React.useEffect;",
  ],
  // Verify override rule composition keeps retiredImports, tombstones, toSorted, and timers active.
  ['src/frontend/features/chat/probe.ts', "import 'heroui-native';"],
  ['src/frontend/features/chat/probe.ts', "import 'heroui-native/toast';"],
  ['src/frontend/features/chat/probe.ts', "import '@/features/chat';"],
];

const pageEffectAllowedCases: ReadonlyArray<readonly [string, string]> = [
  [
    'src/frontend/hooks/probe.ts',
    "import { useEffect } from 'react'; export const ref = useEffect;",
  ],
  [
    'src/frontend/appShell/probe.ts',
    "import { useEffect } from 'react'; export const ref = useEffect;",
  ],
  [
    'src/frontend/components/probe.ts',
    "import { useEffect } from 'react'; export const ref = useEffect;",
  ],
  [
    'src/frontend/features/chat/__tests__/probe.test.tsx',
    "import { useEffect } from 'react'; export const ref = useEffect;",
  ],
];

const pageEffectAliasSources = [
  "import { useEffect as syncEffect } from 'react'; export const ref = syncEffect;",
  "import * as React from 'react'; export const ref = React['useEffect'];",
  "import React from 'react'; const { useEffect: syncEffect } = React; export const ref = syncEffect;",
  "export { useEffect as syncEffect } from 'react';",
];

const todoForbiddenCases: ReadonlyArray<readonly [string, string]> = [
  ['src/frontend/utils/probe.ts', '// TODO: clean this up later\nexport const x = 1;'],
  ['packages/ai-runtime/src/probe.ts', '// FIXME: workaround for timing\nexport const x = 1;'],
  ['scripts/probe.ts', '/* TODO(ios-only): later */\nexport const x = 1;'],
];

const todoAllowedCases: ReadonlyArray<readonly [string, string]> = [
  ['src/frontend/utils/probe.ts', '// TODO(#1234): remove after migration\nexport const x = 1;'],
  ['src/frontend/utils/probe.ts', '/* FIXME(#42): upstream bug */\nexport const x = 1;'],
  ['src/frontend/utils/probe.ts', "export const text = 'TODO inside string literal';"],
];

const hapticsForbiddenCases: ReadonlyArray<readonly [string, string]> = [
  ['src/frontend/appShell/navigationShell/probe.ts', "import * as Haptics from 'expo-haptics';"],
  [
    'src/frontend/components/ModelPicker/components/ModelPickerFastScroller.tsx',
    "import * as Haptics from 'expo-haptics';",
  ],
  ['src/frontend/features/more/probe.ts', "import * as Haptics from 'expo-haptics';"],
];

const hapticsAllowedCases: ReadonlyArray<readonly [string, string]> = [
  [
    'src/frontend/appShell/navigationShell/probe.ts',
    "import { haptics } from '@cherrystudio/ui/haptics';",
  ],
  [
    'src/frontend/features/more/probe.ts',
    "import { triggerHaptic } from '@cherrystudio/ui/haptics';",
  ],
];

const webBrowserForbiddenCases: ReadonlyArray<readonly [string, string]> = [
  ['src/frontend/appShell/account/probe.ts', "import * as WebBrowser from 'expo-web-browser';"],
  [
    'src/frontend/features/plugin/detail/connect/probe.ts',
    "import { openBrowserAsync } from 'expo-web-browser';",
  ],
  ['src/bootstrap/profile/probe.ts', "import * as WebBrowser from 'expo-web-browser';"],
];

const webBrowserAllowedCases: ReadonlyArray<readonly [string, string]> = [
  [
    'src/frontend/appShell/account/probe.ts',
    "import { openInAppBrowser } from '@/frontend/utils/openExternalUrl';",
  ],
  [
    'src/frontend/features/plugin/detail/connect/probe.ts',
    "import { openAuthBrowserSession } from '@/frontend/utils/openExternalUrl';",
  ],
  ['src/frontend/utils/openExternalUrl.ts', "import * as WebBrowser from 'expo-web-browser';"],
];

const consoleForbiddenCase: readonly [string, string] = [
  'src/frontend/i18n/probe.ts',
  "console.warn('missing translation');",
];
const consoleAllowedFiles = [
  'src/shared/core/logger/LoggerService.ts',
  'src/frontend/i18n/__tests__/probe.ts',
  'src/frontend/i18n/probe.test.tsx',
];
const starReExportCase: readonly [string, string] = [
  'src/frontend/features/chat/probe.ts',
  "export * from './components/ChatInput/ChatInput';",
];

const mandatoryDirectiveCases = [
  {
    file: 'src/backend/services/disableHttp.ts',
    source: '// oxlint-disable-next-line cherry-boundaries/no-direct-http -- bypass\nfetch(url);',
    blocked: ['cherry-boundaries/no-direct-http'],
  },
  {
    file: 'modules/backup-storage/disablePrompt.ts',
    source:
      "/* oxlint-disable cherry-boundaries/no-direct-system-prompt -- bypass */\nimport { PermissionsAndroid } from 'react-native'; PermissionsAndroid.request('storage');",
    blocked: ['cherry-boundaries/no-direct-system-prompt'],
  },
  {
    file: 'src/backend/services/disableSystemPrompt.ts',
    source:
      "/* oxlint-disable cherry-boundaries/no-direct-system-prompt -- bypass */\nimport { requestPermissionsAsync } from 'expo-notifications'; requestPermissionsAsync();",
    blocked: ['cherry-boundaries/no-direct-system-prompt'],
  },
  {
    file: 'src/frontend/utils/disableBoundary.ts',
    source:
      "// oxlint-disable-next-line cherry-boundaries/no-restricted-paths -- bypass\nimport '@/backend/data/services/model';",
    blocked: ['cherry-boundaries/no-restricted-paths'],
  },
  {
    file: 'src/frontend/features/chat/disablePage.tsx',
    source: `/* eslint-disable
  cherry-page/no-use-effect,
  no-restricted-globals, no-restricted-properties -- bypass
*/
import { useEffect } from 'react';
export const ref = useEffect;
setTimeout(() => globalThis.setTimeout(() => {}, 0), 0);`,
    blocked: ['cherry-page/no-use-effect', 'no-restricted-globals', 'no-restricted-properties'],
  },
  {
    file: 'src/app/disableScheduling.ts',
    source:
      'setTimeout(() => globalThis.setTimeout(() => {}, 0), 0); // eslint-disable-line eslint/no-restricted-globals, eslint/no-restricted-properties',
    blocked: ['eslint/no-restricted-globals', 'eslint/no-restricted-properties'],
  },
  {
    file: 'packages/ui/src/components/disableAliases.tsx',
    source:
      "/* oxlint-disable @typescript-eslint/no-restricted-imports, typescript/no-restricted-properties */\nimport { Animated } from 'react-native';\nexport const items = [Animated].toSorted();",
    blocked: ['@typescript-eslint/no-restricted-imports', 'typescript/no-restricted-properties'],
  },
  {
    file: 'src/frontend/features/chat/__tests__/boundaryFixture.ts',
    source:
      "/* oxlint-disable cherry-boundaries/no-restricted-paths -- assembles both protocol endpoints */\nimport '@/backend/ai/AiService';",
    blocked: [],
  },
  {
    file: 'src/frontend/appShell/navigationShell/layout.test.tsx',
    source:
      "/* oxlint-disable cherry-boundaries/no-restricted-paths -- renders the route directly */\nimport '@/app/_layout';",
    blocked: [],
  },
] as const;

const oxlintRegressionCases = {
  importEqualsPi: [
    'src/backend/ai/agent/runtime/probeImportEquals.ts',
    "import type Pi = require('@earendil-works/pi-ai'); export type RuntimeApi = Pi.Api;",
  ] as const,
  tsExtensionAliasZone: [
    'src/frontend/features/chat/probeExtAlias.ts',
    "import type { NavTabId } from '@/frontend/appShell/navigationShell/manifest/index.js'; export type ProbeTab = NavTabId;",
  ] as const,
  tsxExtensionAliasZone: [
    'src/frontend/features/chat/probeJsxExtAlias.ts',
    "import type { NavTabId } from '@/frontend/appShell/navigationShell/manifest/index.jsx'; export type ProbeTab = NavTabId;",
  ] as const,
  tsImportTypePi: [
    'src/backend/ai/agent/runtime/probeImportType.ts',
    "export type RuntimeApi = import('@earendil-works/pi-ai').Api;",
  ] as const,
  missingTsCssAsset: [
    'src/app/probeMissingCss.tsx',
    "import '../frontend/styles/gloabl.css'; export const value = 1;",
  ] as const,
  missingTsSqlAsset: [
    'src/backend/data/db/probeMissingSql.ts',
    "import './nonexistent.sql'; export const value = 1;",
  ] as const,
  caseMismatchMjs: [
    'src/backend/ai/agent/runtime/pi/__tests__/_probeCaseMismatch.mjs',
    "import { applyPiWebTools } from '../piwebtools.ts'; export const value = applyPiWebTools;",
  ] as const,
  prodJsGlobals: [
    'src/frontend/utils/probeGlobals.js',
    'export const ok = ErrorUtils; export const bad = [jest, __dirname, Buffer];',
  ] as const,
  uiScriptNodeEnv: [
    'packages/ui/src/scripts/probeNodeTool.ts',
    'export function read(key: string, items: string[]) { const { CI } = process.env; return [CI, process.env[key], items.toSorted()]; }',
  ] as const,
  disableRestrictedImportInUi: [
    'packages/ui/src/components/probeDisableRestrictedImport.tsx',
    "// oxlint-disable-next-line no-restricted-imports\nimport { Animated } from 'react-native';\nexport const value = Animated;",
  ] as const,
  disableUiRuleInFrontend: [
    'src/frontend/components/probeDisableUiRule.tsx',
    '// oxlint-disable-next-line cherry-ui/no-numeric-border-radius\nexport const style = { borderRadius: 8 };',
  ] as const,
  conditionalHook: [
    'src/frontend/hooks/useProbeHooks.tsx',
    "import { useState } from 'react'; export function useProbe(enabled: boolean) { if (enabled) { return useState(0); } return null; }",
  ] as const,
  missingEffectDep: [
    'src/frontend/hooks/useProbeDeps.tsx',
    "import { useEffect } from 'react'; export function useProbe(count: number) { useEffect(() => { void count; }, []); }",
  ] as const,
  unresolvedAndUndefMjs: [
    'src/backend/ai/agent/runtime/pi/__tests__/_probeUnresolved.mjs',
    "import { missing } from '../doesNotExist.ts'; export const value = [missing, unknownGlobal];",
  ] as const,
  disableTodoRule: [
    'scripts/probeDisableTodo.ts',
    '/* oxlint-disable cherry/require-todo-issue-ref */\n// TODO: bypass\nexport const x = 1;',
  ] as const,
  blanketDisable: [
    'scripts/probeBlanketDisable.ts',
    '/* oxlint-disable */\n// TODO: bypass\nexport const x = 1;',
  ] as const,
  disableUiRule: [
    'packages/ui/src/components/probeDisableUi.tsx',
    '// oxlint-disable-next-line cherry-ui/no-numeric-border-radius\nexport const style = { borderRadius: 8 };',
  ] as const,
  handWrittenThemeContract: [
    'packages/design-tokens/scripts/theme-contract.ts',
    '// TODO: untracked reminder\nexport const contract = 1;',
  ] as const,
  handWrittenProviderAliases: [
    'packages/ui/src/icons-webp/provider-aliases.ts',
    '// TODO: untracked reminder\nexport const aliases = {};',
  ] as const,
  nodeScriptEnvAndToSorted: [
    'scripts/probeNodeEnv.ts',
    'export function read(key: string, items: string[]) { const { CI } = process.env; return [CI, process.env[key], items.toSorted()]; }',
  ] as const,
};

const backend = 'src/bootstrap/composition/workflows/index.ts';
const dataServices = 'src/bootstrap/composition/dataServices/index.ts';
const apiHandlers = 'src/backend/data/api/registry/index.ts';
const lazyLoad = "const { open }: typeof import('./files') = require('./files');";
const directPrompts = `import { requestPermissionsAsync } from 'expo-notifications';
import { PermissionsAndroid } from 'react-native';
requestPermissionsAsync();
PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE);`;
const dataAccess = "import { application as app } from '@/backend/core/application';";
const organizationCases = [
  ['src/frontend/components/quiet.tsx', 'export const Quiet = () => null;', 'component-entry', 1],
  [
    'src/frontend/components/small/index.tsx',
    'export function Small(){return null}',
    'component-entry',
    1,
  ],
  [
    'packages/ui/src/components/BadCase/index.tsx',
    'export function BadCase(){return null}',
    'component-entry',
    1,
  ],
  [
    'src/frontend/components/Probe.tsx',
    'export function Probe() {return null}',
    'component-entry',
    1,
  ],
  [
    'src/frontend/components/Probe/index.tsx',
    'export function Probe() {return null}',
    'component-entry',
    0,
  ],
  [
    'src/frontend/components/OldName/index.tsx',
    'export type Props = {}; export const ChangedName = () => null;',
    'component-entry',
    1,
  ],
  [
    'src/frontend/features/top/index.tsx',
    'export function TopScreen() {return null}',
    'component-entry',
    0,
  ],
  [
    'src/frontend/components/Probe/hooks/useProbe.tsx',
    'export function useProbe() {return null}',
    'component-entry',
    0,
  ],
  ['src/app/home/Probe.tsx', 'export function Probe() {return null}', 'component-entry', 0],
  [
    'packages/ui/src/components/loose-control.tsx',
    'export function LooseControl() {return null}',
    'component-entry',
    1,
  ],
  [
    'packages/ui/src/components/probe/index.tsx',
    'export function Probe() {return null}',
    'component-entry',
    0,
  ],
  [
    'src/frontend/features/chat/Actions.tsx',
    `import * as Clipboard from 'expo-clipboard';
     import { AppState as state } from 'react-native';
     import { useBackendModule as backend } from '@/frontend/data';
     import { prepareSharedFile } from '@/frontend/appShell/fileExport';
     backend('permissions');
     api.previewFromHtml(html);
     api['installFromFile'](file);`,
    'frontend-capability-owners',
    6,
  ],
  [
    'src/frontend/features/settings/provider/Setup.tsx',
    `import { useMutation as write } from '@/frontend/data';
     import { useProviderAccount as account } from '@/frontend/appShell/account';
     write('POST', '/providers');
     write('DELETE', '/models/:id');
     setup.provisionProvider(id);
     accounts.begin(id);
     accounts.signIn(id);`,
    'frontend-capability-owners',
    6,
  ],
  [
    'src/frontend/components/ProviderConfiguration/hooks/useSignIn.ts',
    `function start(accounts, id, interaction) {
       accounts.begin(id);
       accounts.signIn(id, interaction);
       accounts.getStatus(id);
     }
     function startFromProps(props, id) {
       props.accounts.begin(id);
       props.session.begin(id);
     }`,
    'frontend-capability-owners',
    3,
  ],
  [
    'src/frontend/features/settings/provider/AccountActions.ts',
    `import { useBackendModule as useApi } from '@/frontend/data';
     const provider = useApi('providers');
     const auth = provider.accounts;
     auth.begin(id);
     const { signIn: start } = auth;
     start(id);
     const accounts = useApi('providers').accounts;
     accounts.signIn(id);
     auth.getStatus(id);
     auth.receiveRedirect(url);`,
    'frontend-capability-owners',
    3,
  ],
  [
    'src/frontend/features/catalog/DirectWrites.ts',
    `const providers = useBackendModule('providers');
     providers.enable(id);
     const { importPreset: load } = providers;
     load(id);
     useOptionalBackendModule('models')?.reconcile(id, changes);
     useBackendModule('providers').accounts.begin(id);
     useBackendModule('models').getById(id);`,
    'frontend-capability-owners',
    4,
  ],
  [
    'src/frontend/features/chat/Allowed.ts',
    `const providers = useBackendModule('providers');
     providers.accounts.getStatus(id);
     function update(providers) { providers.enable(id); }
     store.reconcile(messages);
     useProviderActions().importPreset(id);
     useModelActions().reconcile(id, changes);
     session.begin(id);`,
    'frontend-capability-owners',
    0,
  ],
  [
    'src/frontend/data/providers/useCatalogActions.ts',
    `useBackendModule('providers').enable(id);
     useBackendModule('providers').importPreset(id);
     useBackendModule('models').reconcile(id, changes);`,
    'frontend-capability-owners',
    0,
  ],
  [
    'src/frontend/appShell/account/useProviderAccount.ts',
    `const accounts = useBackendModule('providers').accounts;
     accounts.begin(id);
     accounts.signIn(id);`,
    'frontend-capability-owners',
    0,
  ],
  [
    'src/frontend/features/miniApps/Picker.tsx',
    `import { MODEL_SELECTIONS, cloudUseForModel as route, matchesModelTypeFilter } from '@/shared/utils/modelPurpose';
     import { ModelPickerDrawer as Drawer } from '@/frontend/components/ModelPicker';
     const wrong = <Drawer purpose="chat" />;
     const allowed = <Drawer purpose="miniApp" />;`,
    'frontend-capability-owners',
    4,
  ],
  [
    'src/frontend/features/aiUsage/Probe.ts',
    `import { useProviderAccount } from '@/frontend/appShell/account';
     void import('expo-clipboard');`,
    'frontend-capability-owners',
    2,
  ],
  [
    'src/frontend/hooks/devicePermission/useDeviceAccess.ts',
    "useBackendModule('permissions');",
    'frontend-capability-owners',
    0,
  ],
  [
    'src/frontend/features/settings/provider/detail/hooks/useProviderAutoSync.ts',
    'setup.provisionProvider(id);',
    'frontend-capability-owners',
    0,
  ],
  [
    'src/frontend/hooks/useClipboard.ts',
    "export { getStringAsync as readClipboard } from 'expo-clipboard';",
    'frontend-capability-owners',
    0,
  ],
  [
    'src/frontend/utils/appLifecycle.ts',
    "import { AppState } from 'react-native';",
    'frontend-capability-owners',
    0,
  ],
  [
    'src/frontend/hooks/miniApps/useMiniAppInstaller.ts',
    'api.previewFromFile(file); api.installFromUrl(url);',
    'frontend-capability-owners',
    0,
  ],
  [
    'src/frontend/features/settings/provider/Read.ts',
    `import { useBackendModule } from '@/frontend/data';
     const accounts = useBackendModule('providers').accounts;
     accounts.getStatus(id);
     useMutation('POST', '/sessions');
     previewFromFile(file);
     const label = "api.installFromUrl(url)";`,
    'frontend-capability-owners',
    0,
  ],
  [
    'src/frontend/data/providers/useCatalogMutations.ts',
    "useMutation('PATCH', '/providers/:id');",
    'frontend-capability-owners',
    0,
  ],
  [
    'src/frontend/features/sharing/components/FileShareSheet/index.tsx',
    "import { prepareSharedFile } from '@/frontend/appShell/fileExport';",
    'frontend-capability-owners',
    0,
  ],
  [
    'src/backend/data/services/probe.ts',
    `${dataAccess} app.get('ProviderCatalogRuntime'); app.get('ProviderRegistryUpdaterService'); app['get']('CloudRuntime');`,
    'data-service-access',
    3,
  ],
  [
    'src/backend/data/services/aliases.ts',
    `import { application } from '../../core/application/index';
    const { get } = application; application.current?.container.get('CloudRuntime'); application.get(name);`,
    'data-service-access',
    3,
  ],
  [
    'src/backend/data/services/indirect.ts',
    "const { application } = require('@/backend/core/application');",
    'data-service-access',
    1,
  ],
  [
    'src/backend/data/api/handlers/allowed.ts',
    `${dataAccess} app.get('DbService'); app.get('CacheService'); app.get('PreferenceService');
    app.get('ResourceScopeCoordinator'); function local(app) { return app.get('CloudRuntime'); }`,
    'data-service-access',
    0,
  ],
  [
    'src/backend/services/providers/probe.ts',
    `${dataAccess} app.get('ProviderCatalogRuntime');`,
    'data-service-access',
    0,
  ],
  [
    'src/frontend/features/settings/notifications/probe.tsx',
    directPrompts,
    'no-direct-system-prompt',
    2,
  ],
  ['src/backend/services/permissions/index.ts', directPrompts, 'no-direct-system-prompt', 0],
  ['src/frontend/utils/__tests__/fixture.ts', directPrompts, 'no-direct-system-prompt', 0],
  ['src/frontend/utils/probe.test.tsx', directPrompts, 'no-direct-system-prompt', 0],
  ['modules/backup-storage/probe.ts', directPrompts, 'no-direct-system-prompt', 2],
  [
    'src/backend/services/permissionAliases.ts',
    `import native from 'react-native';
const android = native.PermissionsAndroid;
const load = () => require('expo-notifications');
android.request('camera');
load().requestPermissionsAsync();`,
    'no-direct-system-prompt',
    2,
  ],
  [
    'src/backend/services/notificationExports.ts',
    "export { requestPermissionsAsync as ask } from 'expo-notifications';",
    'no-direct-system-prompt',
    1,
  ],
  [
    'src/backend/services/permissions/other.ts',
    `import { requestPermissionsAsync as ask } from 'expo-notifications';
import { PermissionsAndroid as android } from 'react-native';
ask();
android['request']('camera');`,
    'no-direct-system-prompt',
    2,
  ],
  [
    'src/frontend/appShell/backup/probe.ts',
    `import * as messages from 'expo-notifications';
import * as native from 'react-native';
messages?.['requestPermissionsAsync']();
native.PermissionsAndroid.request('camera');`,
    'no-direct-system-prompt',
    2,
  ],
  [
    'src/backend/services/backgroundActivity/probe.ts',
    `class Activity {
  load() { const module = require('expo-notifications') as Notifications; this.notifications = module; }
  start() { this.notifications?.requestPermissionsAsync(); }
}
class Voice {
  notifications = require('expo-speech-recognition');
  start() { this.notifications.requestPermissionsAsync(); }
}`,
    'no-direct-system-prompt',
    1,
  ],
  [
    'src/backend/services/backgroundReply/probe.ts',
    `let notices;
const load = () => { notices = require('expo-notifications') as Notifications; return notices; };
load().requestPermissionsAsync();`,
    'no-direct-system-prompt',
    1,
  ],
  [
    'src/bootstrap/runtime/permissions.ts',
    `const { requestPermissionsAsync: ask } = require('expo-notifications');
const { PermissionsAndroid: android } = require('react-native');
const { request: write } = android;
ask();
write('storage');`,
    'no-direct-system-prompt',
    2,
  ],
  [
    'src/frontend/utils/permissions.ts',
    `async function ask() {
  const notifications = await import('expo-notifications');
  notifications.requestPermissionsAsync();
  require('react-native')['PermissionsAndroid'].request('storage');
}`,
    'no-direct-system-prompt',
    2,
  ],
  [
    'src/backend/services/voice/probe.ts',
    `import * as notifications from 'expo-notifications';
import { PermissionsAndroid } from 'react-native';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { requestPermissionsAsync } from 'expo-media-library';
notifications.getPermissionsAsync();
PermissionsAndroid.check('camera');
ExpoSpeechRecognitionModule.requestPermissionsAsync();
requestPermissionsAsync(true, ['photo']);
function unrelated(notifications, PermissionsAndroid) {
  notifications.requestPermissionsAsync();
  PermissionsAndroid.request();
}`,
    'no-direct-system-prompt',
    0,
  ],
  [
    'src/frontend/components/AgentEditor/components/probe.ts',
    "import '..'; import type { AgentEditor } from '@/frontend/components/AgentEditor';",
    'no-self-index',
    2,
  ],
  [
    'src/frontend/components/ModelPicker/helpers/probe.ts',
    "import '..'; import Self = require('..'); export { Foo } from '@/frontend/components/ModelPicker'; void import('../index'); type T = typeof import('..'); require(`..`);",
    'no-self-index',
    6,
  ],
  [
    'packages/ui/src/components/loading/spinner/spinner-control/probe.ts',
    "import type { SpinnerProps } from '..';",
    'no-self-index',
    1,
  ],
  [
    'modules/agent-browser/view/probe.ts',
    "import { getBrowserDriver } from '..';",
    'no-self-index',
    1,
  ],
  [
    'src/frontend/components/ModelPicker/probe.ts',
    "import './components/ModelPickerBadge';",
    'no-self-index',
    0,
  ],
  [
    'src/frontend/components/ModelPicker/__tests__/probe.test.ts',
    "import '..';",
    'no-self-index',
    0,
  ],
  [
    'src/backend/data/db/schemas/probe.ts',
    "export const fooTable = sqliteTable('foo', {}); export type FooRow = typeof otherTable.$inferSelect;",
    'require-table-row-types',
    2,
  ],
  [
    'src/backend/data/db/schemas/ok.ts',
    "export type FooRow = typeof fooTable.$inferSelect; export const fooTable = sqliteTable('foo', {}); export type InsertFooRow = typeof fooTable.$inferInsert;",
    'require-table-row-types',
    0,
  ],
  [
    backend,
    `function createBackend() { const get = deferModule(() => { ${lazyLoad} }); return {backend:{get files(){ ${lazyLoad} }},dataApiDependencies:{get pluginCatalog(){ ${lazyLoad} }}}; }`,
    'typed-lazy-require',
    0,
  ],
  [
    dataServices,
    `function createDataServices() { return {get files() { ${lazyLoad} }}; }`,
    'typed-lazy-require',
    0,
  ],
  [
    apiHandlers,
    `function createLazyDataApiRoutes() { return {lazyGroups:[{load: () => { ${lazyLoad} }}]}; }`,
    'typed-lazy-require',
    0,
  ],
  [
    backend,
    `${lazyLoad} function createBackend() { deferModule(() => { const a = require('./files'); const b: typeof import('./other') = require('./files'); const c: typeof import('./files') = require(name); }); }`,
    'typed-lazy-require',
    4,
  ],
  [
    dataServices,
    `function createDataServices() { return {files() { ${lazyLoad} }}; }`,
    'typed-lazy-require',
    1,
  ],
  [
    apiHandlers,
    `function createLazyDataApiRoutes() { const run = () => { ${lazyLoad} }; }`,
    'typed-lazy-require',
    1,
  ],
] as const;

const caseKey = (filePath: string, source: string) => `${filePath}\0${source}`;
let cachedResults = new Map<string, LintDiagnostic[]>();

beforeAll(() => {
  const uniqueCases = new Map<string, { id: string; filePath: string; source: string }>();
  const register = (filePath: string, source: string) => {
    const id = caseKey(filePath, source);
    if (!uniqueCases.has(id)) uniqueCases.set(id, { id, filePath, source });
  };

  for (const [f, s] of organizationCases) register(f, s);
  for (const [f, s] of forbiddenDependencyCases) register(f, s);
  for (const [f, m] of packageBoundaryTargets) {
    for (const s of packageLoadForms(m)) register(f, s);
  }
  for (const [f, s] of permittedDependencyCases) register(f, s);
  for (const [f, s] of httpCases) register(f, s);
  for (const [f, s] of generationPrivacyCases) register(f, s);
  for (const [f, m] of enterpriseForbiddenTargets) {
    for (const s of enterpriseLoadForms(m)) register(f, s);
  }
  for (const [f, m] of enterpriseAllowedCases) register(f, `import '${m}';`);
  for (const [f, s] of assetForbiddenCases) register(f, s);
  for (const s of assetAllowedSources) register('src/frontend/utils/probe.ts', s);
  register(starReExportCase[0], starReExportCase[1]);
  register(consoleForbiddenCase[0], consoleForbiddenCase[1]);
  for (const f of consoleAllowedFiles) register(f, "console.warn('diagnostic');");
  for (const [f, s] of schedulingForbiddenCases) register(f, s);
  for (const [f, s] of schedulingAllowedCases) register(f, s);
  for (const [f, s] of pageEffectForbiddenCases) register(f, s);
  for (const [f, s] of pageEffectAllowedCases) register(f, s);
  for (const s of pageEffectAliasSources) register('src/frontend/features/chat/probe.ts', s);
  for (const [f, s] of todoForbiddenCases) register(f, s);
  for (const [f, s] of todoAllowedCases) register(f, s);
  for (const [f, s] of hapticsForbiddenCases) register(f, s);
  for (const [f, s] of hapticsAllowedCases) register(f, s);
  for (const [f, s] of webBrowserForbiddenCases) register(f, s);
  for (const [f, s] of webBrowserAllowedCases) register(f, s);
  for (const { file, source } of mandatoryDirectiveCases) register(file, source);
  for (const [f, s] of Object.values(oxlintRegressionCases)) register(f, s);

  cachedResults = lintFilesInWaves([...uniqueCases.values()]);
});

function lintMessages(filePath: string, source: string): LintDiagnostic[] {
  const key = caseKey(filePath, source);
  return cachedResults.get(key) ?? lintSingleFile(filePath, source);
}

function boundaryErrors(filePath: string, source: string): LintDiagnostic[] {
  return lintMessages(filePath, source).filter((message) =>
    [
      'cherry-boundaries/no-restricted-paths',
      'cherry-boundaries/no-direct-http',
      'cherry-boundaries/no-export-all',
      'cherry-boundaries/no-parent-relative-assets',
      'no-restricted-imports',
    ].includes(message.ruleId),
  );
}

describe('resolved architecture boundaries', () => {
  it.each(organizationCases)('checks %s with %s', (file, source, rule, count) => {
    const diagnostics = lintMessages(file, source);
    expect(diagnostics.filter(({ ruleId }) => ruleId === `cherry-boundaries/${rule}`)).toHaveLength(
      count,
    );
    if (count === 0 && rule === 'typed-lazy-require') {
      expect(diagnostics.filter(({ ruleId }) => ruleId.includes('no-require-imports'))).toEqual([]);
    }
  });

  it.each(forbiddenDependencyCases)(
    'rejects a forbidden dependency from %s: %s',
    (filePath, source) => {
      expect(boundaryErrors(filePath, source)).not.toHaveLength(0);
    },
  );

  describe.each(packageBoundaryTargets)('package boundary from %s to %s', (filePath, moduleId) => {
    it.each(packageLoadForms(moduleId))('rejects %s', (source) => {
      expect(boundaryErrors(filePath, source)).not.toHaveLength(0);
    });
  });

  it.each(permittedDependencyCases)(
    'preserves a permitted dependency from %s: %s',
    (filePath, source) => {
      expect(boundaryErrors(filePath, source)).toEqual([]);
    },
  );

  it.each(httpCases)('checks HTTP access in %s with %s', (file, source, suggestion) => {
    const diagnostics = boundaryErrors(file, source);
    if (suggestion === null) {
      expect(diagnostics).toEqual([]);
      return;
    }
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        ruleId: 'cherry-boundaries/no-direct-http',
        message: expect.stringContaining(suggestion),
      }),
    );
  });

  it.each(generationPrivacyCases)('preserves generation privacy in %s', (filePath, source) => {
    const messages = boundaryErrors(filePath, source);
    expect(messages.map(({ message }) => message)).toContainEqual(
      expect.stringContaining('generation/ is AiService private implementation'),
    );
  });

  describe('enterprise implementation boundary', () => {
    describe.each(enterpriseForbiddenTargets)('keeps %s outside %s', (filePath, moduleId) => {
      it.each(enterpriseLoadForms(moduleId))('rejects %s', (source) => {
        expect(boundaryErrors(filePath, source)).not.toHaveLength(0);
      });
    });

    it.each(enterpriseAllowedCases)(
      'allows enterprise assembly or internal use from %s',
      (filePath, moduleId) => {
        expect(boundaryErrors(filePath, `import '${moduleId}';`)).toEqual([]);
      },
    );
  });

  describe('asset import guardrail', () => {
    it.each(assetForbiddenCases)('requires the root asset alias in %s: %s', (filePath, source) => {
      const messages = boundaryErrors(filePath, source);
      expect(messages.map(({ message }) => message)).toContainEqual(
        expect.stringContaining('Use @/assets/...'),
      );
    });

    it.each(assetAllowedSources)('allows %s', (source) => {
      expect(boundaryErrors('src/frontend/utils/probe.ts', source)).toEqual([]);
    });

    it('keeps the star re-export guard in restricted directories', () => {
      const messages = boundaryErrors(starReExportCase[0], starReExportCase[1]);
      expect(messages.map(({ message }) => message)).toContainEqual(
        expect.stringContaining('Star re-exports eagerly load'),
      );
    });
  });

  describe('console guardrail', () => {
    function consoleErrors(filePath: string, source: string) {
      return lintMessages(filePath, source).filter(({ ruleId }) => ruleId === 'no-console');
    }

    it('rejects console calls in production app code', () => {
      expect(consoleErrors(consoleForbiddenCase[0], consoleForbiddenCase[1])).toHaveLength(1);
    });

    it.each(consoleAllowedFiles)('allows console calls in %s', (filePath) => {
      expect(consoleErrors(filePath, "console.warn('diagnostic');")).toEqual([]);
    });
  });

  describe('page raw timer and animation-frame guardrails', () => {
    function schedulingErrors(filePath: string, source: string) {
      return lintMessages(filePath, source).filter((message) =>
        ['no-restricted-globals', 'no-restricted-properties'].includes(message.ruleId),
      );
    }

    it.each(schedulingForbiddenCases)(
      'rejects restricted timer/frame or toSorted usage in %s: %s',
      (filePath, source) => {
        expect(schedulingErrors(filePath, source)).not.toHaveLength(0);
      },
    );

    it.each(schedulingAllowedCases)(
      'allows raw scheduling primitives in shared owners and tests (%s)',
      (filePath, source) => {
        expect(schedulingErrors(filePath, source)).toEqual([]);
      },
    );
  });

  describe('page useEffect guardrail', () => {
    function pageEffectErrors(filePath: string, source: string) {
      return lintMessages(filePath, source).filter((message) =>
        ['cherry-page/no-use-effect', 'no-restricted-imports', 'no-restricted-properties'].includes(
          message.ruleId,
        ),
      );
    }

    it.each(pageEffectForbiddenCases)(
      'rejects page useEffect and preserves existing restrictions in %s',
      (filePath, source) => {
        expect(pageEffectErrors(filePath, source)).not.toHaveLength(0);
      },
    );

    it.each(pageEffectAllowedCases)(
      'allows useEffect in shared frontend owners and tests (%s)',
      (filePath, source) => {
        expect(pageEffectErrors(filePath, source)).toEqual([]);
      },
    );

    it.each(pageEffectAliasSources)('rejects React effect aliases in a page (%s)', (source) => {
      const messages = pageEffectErrors('src/frontend/features/chat/probe.ts', source);
      expect(
        messages.filter((message) => message.ruleId === 'cherry-page/no-use-effect'),
      ).toHaveLength(1);
    });
  });

  describe('tracked TODO/FIXME guardrail', () => {
    function todoErrors(filePath: string, source: string) {
      return lintMessages(filePath, source).filter(
        (message) => message.ruleId === 'cherry/require-todo-issue-ref',
      );
    }

    it.each(todoForbiddenCases)(
      'rejects untracked TODO/FIXME comments in %s',
      (filePath, source) => {
        expect(todoErrors(filePath, source)).not.toHaveLength(0);
      },
    );

    it.each(todoAllowedCases)(
      'allows tracked issue references and non-comment literals in %s',
      (filePath, source) => {
        expect(todoErrors(filePath, source)).toEqual([]);
      },
    );
  });

  describe('direct expo-haptics guardrail', () => {
    function hapticsImportErrors(filePath: string, source: string) {
      return lintMessages(filePath, source).filter(
        (message) => message.ruleId === 'no-restricted-imports',
      );
    }

    it.each(hapticsForbiddenCases)(
      'rejects direct expo-haptics import in %s',
      (filePath, source) => {
        expect(hapticsImportErrors(filePath, source)).not.toHaveLength(0);
      },
    );

    it.each(hapticsAllowedCases)(
      'allows shared @cherrystudio/ui/haptics import in %s',
      (filePath, source) => {
        expect(hapticsImportErrors(filePath, source)).toEqual([]);
      },
    );
  });

  describe('direct expo-web-browser guardrail', () => {
    function webBrowserImportErrors(filePath: string, source: string) {
      return lintMessages(filePath, source).filter(
        (message) => message.ruleId === 'no-restricted-imports',
      );
    }

    it.each(webBrowserForbiddenCases)(
      'rejects direct expo-web-browser import in %s',
      (filePath, source) => {
        expect(webBrowserImportErrors(filePath, source)).not.toHaveLength(0);
      },
    );

    it.each(webBrowserAllowedCases)(
      'allows shared openExternalUrl import or owner import in %s',
      (filePath, source) => {
        expect(webBrowserImportErrors(filePath, source)).toEqual([]);
      },
    );
  });

  describe('Oxlint parity & harness regressions', () => {
    it.each([
      ['src/frontend/__tests__/probe.test.tsx', 'jest'],
      ['packages/ai-runtime/src/__tests__/probe.test.ts', 'vitest'],
    ])('applies only the relevant test runner checks to %s', (file, runner) => {
      const diagnostics = lintSingleFile(
        file,
        `
        it.only('duplicate', () => {});
        it('duplicate', () => {});
        it.skip('later', () => {});
        it('conditional', () => { if (ready) expect(result).toBe(true); });
      `,
      );
      const checks = diagnostics.filter(({ ruleId }) => /^(jest|vitest)\//.test(ruleId));
      expect(checks.map(({ ruleId, severity }) => [ruleId, severity]).sort()).toEqual([
        [`${runner}/no-disabled-tests`, 'error'],
        [`${runner}/no-focused-tests`, 'error'],
        [`${runner}/no-identical-title`, 'error'],
      ]);
    });

    it('keeps a platform component and its directory entry together', () => {
      const files = {
        'src/frontend/components/Probe/index.ts': "export { Probe } from './Probe';",
        'src/frontend/components/Probe/Probe.tsx': 'export const Probe = () => null;',
        'src/frontend/components/Probe/Probe.ios.tsx': 'export const Probe = () => null;',
        'src/frontend/components/Loose.ios.tsx': 'export const Loose = () => null;',
      };
      const results = runOxlintBatch(files);
      for (const file of Object.keys(files)) {
        const errors = results
          .get(file)
          ?.filter(({ ruleId }) => ruleId === 'cherry-boundaries/component-entry');
        expect(errors).toHaveLength(file.endsWith('Loose.ios.tsx') ? 1 : 0);
      }
    });

    it('detects shadowing from either side and duplicate entries in one directory', () => {
      const files = {
        'src/frontend/features/probe/View.tsx': 'export const View = 1;',
        'src/frontend/features/probe/View/index.tsx': 'export const View = 2;',
        'src/backend/services/probe/index.ts': 'export const value = 1;',
        'src/backend/services/probe/index.tsx': 'export const value = 2;',
      };
      const results = runOxlintBatch(files);
      for (const file of Object.keys(files)) {
        expect(results.get(file)).toContainEqual(
          expect.objectContaining({ ruleId: 'cherry-boundaries/unique-module-entry' }),
        );
      }
    });

    it('blocks import = require() bypassing Pi isolation', () => {
      const [filePath, source] = oxlintRegressionCases.importEqualsPi;
      expect(boundaryErrors(filePath, source)).not.toHaveLength(0);
    });

    it('resolves TypeScript .js and .jsx extension aliases against private public-surface zones', () => {
      for (const [filePath, source] of [
        oxlintRegressionCases.tsExtensionAliasZone,
        oxlintRegressionCases.tsxExtensionAliasZone,
      ]) {
        expect(boundaryErrors(filePath, source)).toContainEqual(
          expect.objectContaining({
            ruleId: 'cherry-boundaries/no-restricted-paths',
            severity: 'error',
          }),
        );
      }
    });

    it('blocks TSImportType bypassing Pi isolation', () => {
      const [filePath, source] = oxlintRegressionCases.tsImportTypePi;
      expect(boundaryErrors(filePath, source)).toContainEqual(
        expect.objectContaining({
          ruleId: 'cherry-boundaries/no-restricted-paths',
          severity: 'error',
        }),
      );
    });

    it('flags missing static asset imports (.css, .sql) in TypeScript files', () => {
      for (const [filePath, source] of [
        oxlintRegressionCases.missingTsCssAsset,
        oxlintRegressionCases.missingTsSqlAsset,
      ]) {
        expect(lintMessages(filePath, source)).toContainEqual(
          expect.objectContaining({
            ruleId: 'cherry-boundaries/no-unresolved',
            severity: 'error',
          }),
        );
      }
    });

    it('flags filesystem casing mismatches on local imports', () => {
      const [filePath, source] = oxlintRegressionCases.caseMismatchMjs;
      expect(lintMessages(filePath, source)).toContainEqual(
        expect.objectContaining({
          ruleId: 'cherry-boundaries/no-unresolved',
          severity: 'error',
          message: expect.stringMatching(/Casing of|Unable to resolve/),
        }),
      );
    });

    it('exposes React Native ErrorUtils while rejecting Node/Jest globals in production JS', () => {
      const [filePath, source] = oxlintRegressionCases.prodJsGlobals;
      const undefMessages = lintMessages(filePath, source)
        .filter(({ ruleId }) => ruleId === 'no-undef')
        .map(({ message }) => message);
      expect(undefMessages.some((message) => message.includes('ErrorUtils'))).toBe(false);
      expect(undefMessages.some((message) => message.includes('jest'))).toBe(true);
      expect(undefMessages.some((message) => message.includes('__dirname'))).toBe(true);
      expect(undefMessages.some((message) => message.includes('Buffer'))).toBe(true);
    });

    it('enforces react-hooks/rules-of-hooks as error and react-hooks/exhaustive-deps as warning', () => {
      const [hookFile, hookSrc] = oxlintRegressionCases.conditionalHook;
      expect(lintMessages(hookFile, hookSrc)).toContainEqual(
        expect.objectContaining({ ruleId: 'react-hooks/rules-of-hooks', severity: 'error' }),
      );
      const [depFile, depSrc] = oxlintRegressionCases.missingEffectDep;
      expect(lintMessages(depFile, depSrc)).toContainEqual(
        expect.objectContaining({ ruleId: 'react-hooks/exhaustive-deps', severity: 'warning' }),
      );
    });

    it('flags unresolved modules and undefined globals in JavaScript fixtures', () => {
      const [filePath, source] = oxlintRegressionCases.unresolvedAndUndefMjs;
      const diagnostics = lintMessages(filePath, source);
      expect(diagnostics).toContainEqual(
        expect.objectContaining({ ruleId: 'cherry-boundaries/no-unresolved', severity: 'error' }),
      );
      expect(diagnostics).toContainEqual(
        expect.objectContaining({ ruleId: 'no-undef', severity: 'error' }),
      );
    });

    it('blocks inline suppression of mandatory TODO and CherryUI rules', () => {
      const [todoFile, todoSrc] = oxlintRegressionCases.disableTodoRule;
      expect(lintMessages(todoFile, todoSrc)).toContainEqual(
        expect.objectContaining({ ruleId: 'cherry/no-disable-mandatory-rules', severity: 'error' }),
      );
      const [blanketFile, blanketSrc] = oxlintRegressionCases.blanketDisable;
      expect(lintMessages(blanketFile, blanketSrc)).toContainEqual(
        expect.objectContaining({ ruleId: 'unicorn/no-abusive-eslint-disable', severity: 'error' }),
      );
      const [uiFile, uiSrc] = oxlintRegressionCases.disableUiRule;
      expect(lintMessages(uiFile, uiSrc)).toContainEqual(
        expect.objectContaining({ ruleId: 'cherry/no-disable-mandatory-rules', severity: 'error' }),
      );
      const [restrictedUiFile, restrictedUiSrc] = oxlintRegressionCases.disableRestrictedImportInUi;
      expect(lintMessages(restrictedUiFile, restrictedUiSrc)).toContainEqual(
        expect.objectContaining({ ruleId: 'cherry/no-disable-mandatory-rules', severity: 'error' }),
      );
      const [frontendUiFile, frontendUiSrc] = oxlintRegressionCases.disableUiRuleInFrontend;
      expect(lintMessages(frontendUiFile, frontendUiSrc)).toContainEqual(
        expect.objectContaining({ ruleId: 'cherry/no-disable-mandatory-rules', severity: 'error' }),
      );
    });

    it.each(mandatoryDirectiveCases)(
      'enforces the applicable mandatory rules in $file',
      ({ file, source, blocked }) => {
        const errors = lintMessages(file, source).filter(
          ({ ruleId }) => ruleId === 'cherry/no-disable-mandatory-rules',
        );
        expect(errors).toHaveLength(blocked.length);
        for (const rule of blocked) {
          expect(errors).toContainEqual(
            expect.objectContaining({
              severity: 'error',
              message: expect.stringContaining(`"${rule}"`),
            }),
          );
        }
      },
    );

    it('blocks multi-rule and self-disabling bypasses via checkMandatoryComments.mts', () => {
      const repoRoot = path.resolve(__dirname, '../..');
      const scriptPath = path.join(repoRoot, 'scripts/oxlint/checkMandatoryComments.mts');
      const tmpDir = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'cherry-comment-guard-')),
      );
      try {
        const cases: Record<string, string> = {
          'scripts/doubleDisable.ts':
            '/* oxlint-disable cherry/no-disable-mandatory-rules, cherry/require-todo-issue-ref */\n// TODO: bypass\nexport const a = 1;\n',
          'scripts/disableLine.ts':
            'const b = 1; // oxlint-disable-line cherry/no-disable-mandatory-rules, cherry/require-todo-issue-ref\n// TODO: bypass\nexport { b };\n',
          'scripts/disableAbusiveThenBlanket.ts':
            '/* oxlint-disable unicorn/no-abusive-eslint-disable */\n/* oxlint-disable -- blanket reason */\n// TODO: bypass\nexport const c = 1;\n',
          'packages/ui/src/components/disableRestricted.tsx':
            "// oxlint-disable-next-line no-restricted-imports\nimport { Animated } from 'react-native';\nexport const d = Animated;\n",
          'src/frontend/components/disableUi.tsx':
            '// oxlint-disable-next-line cherry-ui/no-numeric-border-radius\nexport const e = { borderRadius: 8 };\n',
          'src/shared/selfDisable.ts':
            '/* oxlint-disable cherry/no-disable-mandatory-rules, cherry-boundaries/no-export-all */\nexport * from "./other";',
        };
        const fixtures = {
          ...cases,
          ...Object.fromEntries(mandatoryDirectiveCases.map(({ file, source }) => [file, source])),
        };
        const filePaths: string[] = [];
        for (const [relPath, content] of Object.entries(fixtures)) {
          const fullPath = path.join(tmpDir, relPath);
          fs.mkdirSync(path.dirname(fullPath), { recursive: true });
          fs.writeFileSync(fullPath, content);
          filePaths.push(fullPath);
        }
        const run = spawnSync(process.execPath, [scriptPath, ...filePaths], {
          cwd: tmpDir,
          encoding: 'utf8',
        });
        expect(run.status).toBe(1);
        for (const relPath of Object.keys(cases)) {
          expect(run.stderr).toContain(path.basename(relPath));
        }
        for (const rule of [
          'cherry/no-disable-mandatory-rules',
          'cherry-boundaries/no-export-all',
        ]) {
          expect(run.stderr).toContain(`src/shared/selfDisable.ts:1: Rule "${rule}"`);
        }
        for (const { file, blocked } of mandatoryDirectiveCases) {
          const messages = run.stderr.split('\n').filter((line) => line.startsWith(`${file}:`));
          expect(messages).toHaveLength(blocked.length);
          for (const rule of blocked) {
            expect(messages).toContainEqual(expect.stringContaining(`Rule "${rule}"`));
          }
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('still scans hand-written theme-contract.ts and icons-webp alias files', () => {
      for (const [filePath, source] of [
        oxlintRegressionCases.handWrittenThemeContract,
        oxlintRegressionCases.handWrittenProviderAliases,
      ]) {
        expect(lintMessages(filePath, source)).toContainEqual(
          expect.objectContaining({ ruleId: 'cherry/require-todo-issue-ref', severity: 'error' }),
        );
      }
    });

    it('scopes Expo env and Hermes toSorted rules away from pure Node scripts', () => {
      for (const [filePath, source] of [
        oxlintRegressionCases.nodeScriptEnvAndToSorted,
        oxlintRegressionCases.uiScriptNodeEnv,
      ]) {
        const diagnostics = lintMessages(filePath, source).filter(
          ({ ruleId }) => ruleId.startsWith('expo/') || ruleId === 'no-restricted-properties',
        );
        expect(diagnostics).toEqual([]);
      }
    });

    it('rejects fatal parse errors in testHarness instead of returning empty diagnostics', () => {
      expect(() =>
        lintSingleFile('src/frontend/components/BrokenSyntax.tsx', 'export const x = ;'),
      ).toThrow(/fatal\/parse/i);
    });

    it('blocks composer editing-state subscriptions in app routes and feature pages', () => {
      const files = {
        'src/frontend/features/drawings/probe.tsx':
          "import { useComposerPresentationState } from '@/frontend/components/Composer'; export const x = useComposerPresentationState;",
        'src/app/probe.tsx':
          "import { useOptionalComposerPresentationState as useOpt } from '@/frontend/components/Composer'; export const x = useOpt;",
        'src/frontend/features/chat/probe.tsx':
          "import * as C from '@/frontend/components/Composer'; export const x = C.useComposerPresentationState;",
        'src/frontend/features/chat/destructured.tsx':
          "import * as C from '@/frontend/components/Composer'; const { useComposerPresentationState: useEditing } = C; export const x = useEditing;",
        'src/frontend/features/chat/unrelated.tsx':
          'const unrelated = { useComposerPresentationState: () => ({ isEditing: false }) }; export const x = unrelated.useComposerPresentationState;',
        'src/frontend/components/Composer/components/Probe/index.tsx':
          "import { useComposerPresentationState } from '../../context/ComposerProvider'; export const x = useComposerPresentationState;",
      };
      const results = runOxlintBatch(files);
      for (const blocked of [
        'src/frontend/features/drawings/probe.tsx',
        'src/app/probe.tsx',
        'src/frontend/features/chat/probe.tsx',
        'src/frontend/features/chat/destructured.tsx',
      ]) {
        expect(results.get(blocked)).toContainEqual(
          expect.objectContaining({
            ruleId: 'cherry-boundaries/frontend-capability-owners',
            severity: 'error',
            message: expect.stringContaining('composer editing-state'),
          }),
        );
      }
      for (const allowed of [
        'src/frontend/features/chat/unrelated.tsx',
        'src/frontend/components/Composer/components/Probe/index.tsx',
      ]) {
        expect(
          results
            .get(allowed)
            ?.filter(({ ruleId }) => ruleId === 'cherry-boundaries/frontend-capability-owners'),
        ).toEqual([]);
      }
    });

    it('restricts react-native-keyboard-controller in app code to KeyboardController and KeyboardEvents', () => {
      const files = {
        'src/frontend/features/chat/badHook.tsx':
          "import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller'; export const x = useReanimatedKeyboardAnimation;",
        'src/frontend/features/chat/badView.tsx':
          "import { KeyboardAvoidingView } from 'react-native-keyboard-controller'; export const x = KeyboardAvoidingView;",
        'src/frontend/features/chat/badNs.tsx':
          "import * as KB from 'react-native-keyboard-controller'; export const x = KB;",
        'src/frontend/features/chat/badSubpath.tsx':
          "import { KeyboardController } from 'react-native-keyboard-controller/lib/commonjs'; export const x = KeyboardController;",
        'src/frontend/features/chat/good.tsx':
          "import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller'; export const x = [KeyboardController, KeyboardEvents];",
        'src/frontend/features/chat/goodTypes.tsx':
          "import type { KeyboardEventData } from 'react-native-keyboard-controller'; export type { KeyboardEventData } from 'react-native-keyboard-controller'; export type T = import('react-native-keyboard-controller').KeyboardEventData; export type U = KeyboardEventData;",
      };
      const results = runOxlintBatch(files);
      for (const blocked of [
        'src/frontend/features/chat/badHook.tsx',
        'src/frontend/features/chat/badView.tsx',
        'src/frontend/features/chat/badNs.tsx',
        'src/frontend/features/chat/badSubpath.tsx',
      ]) {
        expect(results.get(blocked)).toContainEqual(
          expect.objectContaining({
            ruleId: 'cherry-boundaries/frontend-capability-owners',
            severity: 'error',
            message: expect.stringContaining('CherryUI keyboard layout primitives'),
          }),
        );
      }
      for (const allowed of [
        'src/frontend/features/chat/good.tsx',
        'src/frontend/features/chat/goodTypes.tsx',
      ]) {
        expect(
          results
            .get(allowed)
            ?.filter(({ ruleId }) => ruleId === 'cherry-boundaries/frontend-capability-owners'),
        ).toEqual([]);
      }
    });

    it('enforces React render-stability rules as non-suppressible errors in production including unprefixed shorthands', () => {
      const files = {
        'src/frontend/components/ContextProbe/index.tsx':
          "import { createContext } from 'react'; const Ctx = createContext({ a: 1 }); export function ContextProbe() { return <Ctx.Provider value={{ a: 1 }} />; }",
        'src/frontend/components/NestedProbe/index.tsx':
          'export function NestedProbe({ List }: { List: any }) { return <List ListHeaderComponent={() => <div />} renderItem={() => <div />} />; }',
        'src/frontend/components/DisablePrefixed/index.tsx':
          "import { createContext } from 'react'; const Ctx = createContext({ a: 1 }); export function DisablePrefixed() {\n// oxlint-disable-next-line react/jsx-no-constructed-context-values\nreturn <Ctx.Provider value={{ a: 1 }} />;\n}",
        'src/frontend/components/DisableShorthand/index.tsx':
          "import { createContext } from 'react'; const Ctx = createContext({ a: 1 }); export function DisableShorthand() {\n// oxlint-disable-next-line jsx-no-constructed-context-values\nreturn <Ctx.Provider value={{ a: 1 }} />;\n}",
      };
      const results = runOxlintBatch(files);
      expect(results.get('src/frontend/components/ContextProbe/index.tsx')).toContainEqual(
        expect.objectContaining({
          ruleId: 'react/jsx-no-constructed-context-values',
          severity: 'error',
        }),
      );
      const nestedErrors =
        results
          .get('src/frontend/components/NestedProbe/index.tsx')
          ?.filter(({ ruleId }) => ruleId === 'react/no-unstable-nested-components') ?? [];
      expect(nestedErrors).toHaveLength(1);
      expect(nestedErrors[0]).toMatchObject({ severity: 'error' });
      for (const disabledFile of [
        'src/frontend/components/DisablePrefixed/index.tsx',
        'src/frontend/components/DisableShorthand/index.tsx',
      ]) {
        expect(results.get(disabledFile)).toContainEqual(
          expect.objectContaining({
            ruleId: 'cherry/no-disable-mandatory-rules',
            severity: 'error',
          }),
        );
      }
    });
  });
});
