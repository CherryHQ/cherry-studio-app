import type { AgentSchemas } from './agents';
import type { AgentSessionMessageSchemas } from './agentSessionMessages';
import type { AgentSessionSchemas } from './agentSessions';
import type { AgentToolBindingSchemas } from './agentToolBindings';
import type { AiUsageRecordSchemas } from './aiUsageRecords';
import type { CreationSchemas } from './creations';
import type { DesktopConnectionSchemas } from './desktopConnections';
import type { FileSchemas } from './files';
import type { JobSchemas } from './jobs';
import type { McpServerSchemas } from './mcpServers';
import type { ModelSchemas } from './models';
import type { NotificationSchemas } from './notifications';
import type { PaintingSchemas } from './paintings';
import type { PluginCatalogSchemas } from './pluginCatalog';
import type { PluginConnectionSchemas } from './pluginConnections';
import type { ProviderSchemas } from './providers';
import type { SearchSchemas } from './search';
import type { SkillSchemas } from './skills';
import type { SshProfileSchemas } from './sshProfiles';
import type { TrashSchemas } from './trash';

export type ApiSchemas = SshProfileSchemas &
  TrashSchemas &
  AgentSchemas &
  AgentToolBindingSchemas &
  AgentSessionMessageSchemas &
  AgentSessionSchemas &
  AiUsageRecordSchemas &
  CreationSchemas &
  DesktopConnectionSchemas &
  FileSchemas &
  JobSchemas &
  McpServerSchemas &
  ModelSchemas &
  NotificationSchemas &
  PaintingSchemas &
  PluginCatalogSchemas &
  PluginConnectionSchemas &
  ProviderSchemas &
  SearchSchemas &
  SkillSchemas;
