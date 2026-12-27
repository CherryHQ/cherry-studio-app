import { agentTable } from './agent';
import { agentGlobalSkillTable } from './agentGlobalSkill';
import { agentSessionTable } from './agentSession';
import {
  agentSessionMessagePartTable,
  agentSessionMessageTable,
  agentSessionToolOutputTable,
} from './agentSessionMessage';
import { agentSkillTable } from './agentSkill';
import { agentToolBindingTable } from './agentToolBinding';
import { aiUsageRecordTable } from './aiUsageRecord';
import { appStateTable } from './appState';
import { creationTable, creationFileRefTable } from './creation';
import { creationBoardTable } from './creationBoard';
import { desktopConnectionTable } from './desktopConnection';
import { fileEntryTable } from './file';
import { fileFolderTable, libraryFileTable } from './fileLibrary';
import { jobTable } from './job';
import { mcpServerTable } from './mcpServer';
import {
  miniAppTable,
  miniAppInstallationTable,
  miniAppGrantTable,
  miniAppStorageTable,
  miniAppRecordTable,
} from './miniApp';
import { paintingNodeTable } from './paintingNode';
import { pluginAuthorizationTable } from './pluginAuthorization';
import { preferenceTable } from './preference';
import { userModelTable } from './userModel';
import { userProviderTable } from './userProvider';

export { agentTable } from './agent';
export type { AgentRow, InsertAgentRow } from './agent';
export { agentGlobalSkillTable } from './agentGlobalSkill';
export type { AgentGlobalSkillRow, InsertAgentGlobalSkillRow } from './agentGlobalSkill';
export { agentSkillTable } from './agentSkill';
export type { AgentSkillRow, InsertAgentSkillRow } from './agentSkill';
export { agentToolBindingTable } from './agentToolBinding';
export type { AgentToolBindingRow, InsertAgentToolBindingRow } from './agentToolBinding';
export { agentSessionTable } from './agentSession';
export type { AgentSessionRow, InsertAgentSessionRow } from './agentSession';
export {
  AGENT_SESSION_MESSAGE_FTS_STATEMENTS,
  agentSessionMessagePartTable,
  agentSessionMessageTable,
  agentSessionToolOutputTable,
} from './agentSessionMessage';
export type {
  AgentSessionMessagePartRow,
  AgentSessionMessageStoredData,
  AgentSessionToolOutputRow,
  InsertAgentSessionMessagePartRow,
  InsertAgentSessionToolOutputRow,
  StoredAgentMessagePart,
  AgentSessionMessageRow,
  InsertAgentSessionMessageRow,
} from './agentSessionMessage';
export { aiUsageRecordTable } from './aiUsageRecord';
export type { AiUsageRecordRow, InsertAiUsageRecordRow } from './aiUsageRecord';
export { desktopConnectionTable } from './desktopConnection';
export type { DesktopConnectionRow, InsertDesktopConnectionRow } from './desktopConnection';
export { createOrderedUuid, monotonicUpdateTimestamp } from './_columnHelpers';
export { jobTable } from './job';
export type { InsertJobRow, JobRow } from './job';
export { mcpServerTable } from './mcpServer';
export type { InsertMcpServerRow, McpServerRow } from './mcpServer';
export { creationTable, creationFileRefTable } from './creation';
export { paintingNodeTable } from './paintingNode';
export type { PaintingNodeRow, InsertPaintingNodeRow } from './paintingNode';
export type {
  CreationRow,
  InsertCreationRow,
  CreationFileRefRow,
  InsertCreationFileRefRow,
} from './creation';
export { creationBoardTable } from './creationBoard';
export type { CreationBoardRow, InsertCreationBoardRow } from './creationBoard';
export { PluginSecretReferenceSchema, pluginAuthorizationTable } from './pluginAuthorization';
export type {
  InsertPluginAuthorizationRow,
  PluginAuthorizationRow,
  PluginSecretReference,
} from './pluginAuthorization';
export { REGISTRY_ENRICHABLE_FIELDS, userModelTable } from './userModel';
export type { InsertUserModelRow, RegistryEnrichableField, UserModelRow } from './userModel';
export { userProviderTable } from './userProvider';
export type {
  InsertUserProviderRow,
  StoredEndpointConfigOverride,
  UserProviderRow,
} from './userProvider';

export {
  appStateTable,
  ENTERPRISE_SYNC_STATE_KEY,
  INITIAL_AGENT_RETIRED_KEY,
  LOCAL_AGENT_SEEDED_KEY,
} from './appState';
export type { AppStateRow, InsertAppStateRow } from './appState';
export { fileEntryTable } from './file';
export type { FileEntryRow, InsertFileEntryRow } from './file';
export { fileFolderTable, libraryFileTable } from './fileLibrary';
export type {
  FileFolderRow,
  InsertFileFolderRow,
  InsertLibraryFileRow,
  LibraryFileRow,
} from './fileLibrary';
export { DEFAULT_PREFERENCE_SCOPE, preferenceTable } from './preference';
export type { InsertPreferenceRow, PreferenceRow } from './preference';

export {
  miniAppTable,
  miniAppInstallationTable,
  miniAppGrantTable,
  miniAppStorageTable,
  miniAppRecordTable,
} from './miniApp';
export type {
  MiniAppRow,
  InsertMiniAppRow,
  MiniAppInstallationRow,
  InsertMiniAppInstallationRow,
  MiniAppGrantRow,
  InsertMiniAppGrantRow,
  MiniAppStorageRow,
  InsertMiniAppStorageRow,
  MiniAppRecordRow,
  InsertMiniAppRecordRow,
} from './miniApp';
export const schema = {
  miniAppTable,
  miniAppInstallationTable,
  miniAppGrantTable,
  miniAppStorageTable,
  miniAppRecordTable,
  agentTable,
  agentGlobalSkillTable,
  agentSkillTable,
  agentToolBindingTable,
  agentSessionTable,
  agentSessionMessagePartTable,
  agentSessionMessageTable,
  agentSessionToolOutputTable,
  aiUsageRecordTable,
  appStateTable,
  desktopConnectionTable,
  fileEntryTable,
  fileFolderTable,
  libraryFileTable,
  jobTable,
  mcpServerTable,
  pluginAuthorizationTable,
  creationTable,
  creationFileRefTable,
  paintingNodeTable,
  creationBoardTable,
  preferenceTable,
  userModelTable,
  userProviderTable,
};

export type DatabaseSchema = typeof schema;
