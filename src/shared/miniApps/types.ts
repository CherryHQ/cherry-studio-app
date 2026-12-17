export const MINI_APP_FORMAT = 'cherry-mini-app' as const;
export const MINI_APP_FORMAT_VERSION = 1 as const;
export const MINI_APP_BRIDGE_CHANNEL = 'cherry-mini-app' as const;
export const MINI_APP_BRIDGE_VERSION = '1.0' as const;

export const MINI_APP_MAX_VERSIONS = 10;
export const MINI_APP_MAX_MUTATION_LOG = 100;
export const MINI_APP_MAX_NAME_LENGTH = 80;
export const MINI_APP_MAX_DESCRIPTION_LENGTH = 280;
export const MINI_APP_MAX_SUMMARY_LENGTH = 200;
export const MINI_APP_MAX_KEY_LENGTH = 128;
export const MINI_APP_MAX_TABLE_NAME_LENGTH = 64;
export const MINI_APP_MAX_ROW_ID_LENGTH = 128;
export const MINI_APP_MAX_HTML_BYTES = 2 * 1024 * 1024;
export const MINI_APP_MAX_DATA_BYTES = 4 * 1024 * 1024;
export const MINI_APP_MAX_VALUE_BYTES = 256 * 1024;
export const MINI_APP_MAX_BRIDGE_MESSAGE_BYTES = 512 * 1024;
export const MINI_APP_MAX_ARCHIVE_BYTES = 6 * 1024 * 1024;
export const MINI_APP_MAX_TABLES = 64;
export const MINI_APP_MAX_ROWS_PER_TABLE = 5_000;
export const MINI_APP_MAX_KV_KEYS = 2_000;

export const MINI_APP_ICON_IDS = [
  'sparkles',
  'code',
  'database',
  'calendar',
  'list-checks',
  'gauge',
  'palette',
  'file-text',
  'globe',
  'heart-pulse',
  'package',
  'wrench',
] as const;

export type MiniAppIconId = (typeof MINI_APP_ICON_IDS)[number];

export const MINI_APP_BADGE_TONES = [
  'indigo',
  'green',
  'teal',
  'blue',
  'violet',
  'amber',
  'red',
  'slate',
] as const;

export type MiniAppBadgeTone = (typeof MINI_APP_BADGE_TONES)[number];

export const DEFAULT_MINI_APP_ICON: MiniAppIconId = 'sparkles';
export const DEFAULT_MINI_APP_TONE: MiniAppBadgeTone = 'indigo';

export type MiniAppJsonPrimitive = string | number | boolean | null;
export type MiniAppJsonValue = MiniAppJsonPrimitive | MiniAppJsonObject | MiniAppJsonArray;
export type MiniAppJsonObject = { [key: string]: MiniAppJsonValue };
export type MiniAppJsonArray = MiniAppJsonValue[];

export type MiniAppActor = 'app' | 'agent' | 'user';

export type MiniAppErrorCode =
  | 'invalid_input'
  | 'quota_exceeded'
  | 'not_found'
  | 'already_undone'
  | 'not_latest'
  | 'corrupt_storage'
  | 'unsupported_schema'
  | 'invalid_archive'
  | 'isolation_violation'
  | 'unsupported_method'
  | 'network_blocked';

export class MiniAppProtocolError extends Error {
  readonly code: MiniAppErrorCode;

  constructor(code: MiniAppErrorCode, message: string) {
    super(message);
    this.name = 'MiniAppProtocolError';
    this.code = code;
  }
}

export function isMiniAppProtocolError(error: unknown): error is MiniAppProtocolError {
  return error instanceof MiniAppProtocolError;
}

export type MiniAppManifest = {
  name: string;
  description: string;
  icon: MiniAppIconId;
  tone: MiniAppBadgeTone;
  pinnedToMore: boolean;
  sourceFilename: string | null;
};

export type MiniAppRecord = MiniAppManifest & {
  id: string;
  sourceFileEntryId: string | null;
  sourceLibraryFileId: string | null;
  currentVersion: number;
  latestHtmlHash: string;
  createdAt: number;
  updatedAt: number;
};

export type MiniAppVersionSummary = {
  id: string;
  appId: string;
  version: number;
  htmlHash: string;
  summary: string;
  sourceFileEntryId: string | null;
  restoredFromVersion: number | null;
  createdAt: number;
};

export type MiniAppVersionSnapshot = MiniAppVersionSummary & {
  html: string;
};

export type MiniAppKvEntry = {
  key: string;
  value: MiniAppJsonValue;
  updatedAt: number;
};

export type MiniAppTableRow = {
  table: string;
  id: string;
  data: MiniAppJsonObject;
  createdAt: number;
  updatedAt: number;
};

export type MiniAppTableCondition = {
  field: string;
  op: 'eq' | 'neq' | 'contains' | 'gt' | 'gte' | 'lt' | 'lte';
  value: MiniAppJsonPrimitive;
};

export type MiniAppTableListOptions = {
  orderBy?: 'createdAt' | 'updatedAt' | string;
  orderDirection?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
};

export type MiniAppTableQuery = MiniAppTableListOptions & {
  where?: readonly MiniAppTableCondition[];
};

export type MiniAppQueryRequest =
  | { kind: 'kv.get'; key: string }
  | { kind: 'kv.list'; prefix?: string; limit?: number; offset?: number }
  | { kind: 'tables.list' }
  | { kind: 'table.get'; table: string; id: string }
  | { kind: 'table.list'; table: string; options?: MiniAppTableListOptions }
  | { kind: 'table.query'; table: string; query: MiniAppTableQuery };

export type MiniAppQueryResult =
  | { kind: 'kv.get'; key: string; found: boolean; value: MiniAppJsonValue | null }
  | { kind: 'kv.list'; entries: MiniAppKvEntry[]; total: number }
  | { kind: 'tables.list'; tables: string[] }
  | { kind: 'table.get'; table: string; id: string; row: MiniAppTableRow | null }
  | { kind: 'table.list'; table: string; rows: MiniAppTableRow[]; total: number }
  | { kind: 'table.query'; table: string; rows: MiniAppTableRow[]; total: number };

export type MiniAppMutationOp =
  | { kind: 'kv.set'; key: string; value: MiniAppJsonValue }
  | { kind: 'kv.delete'; key: string }
  | { kind: 'table.insert'; table: string; id?: string; data: MiniAppJsonObject }
  | { kind: 'table.update'; table: string; id: string; patch: MiniAppJsonObject; merge?: boolean }
  | { kind: 'table.delete'; table: string; id: string }
  | { kind: 'table.clear'; table: string };

export type MiniAppUndoInverse =
  | { kind: 'kv.restore'; key: string; value: MiniAppJsonValue; updatedAt: number }
  | { kind: 'kv.delete'; key: string }
  | { kind: 'table.restoreRows'; table: string; rows: MiniAppTableRow[] }
  | { kind: 'table.deleteRow'; table: string; id: string };

export type MiniAppMutationLogEntry = {
  id: string;
  appId: string;
  actor: MiniAppActor;
  summary: string;
  op:
    | { kind: 'kv.set' | 'kv.delete'; key: string }
    | { kind: 'table.insert' | 'table.update' | 'table.delete' | 'table.clear'; table: string };
  /** Released after undo to avoid counting the restored data twice. */
  inverse: MiniAppUndoInverse | null;
  undoneAt: number | null;
  createdAt: number;
};

export type MiniAppMutationExecutionResult = {
  mutationId: string | null;
  summary: string;
  opKind: MiniAppMutationOp['kind'];
  affectedCount: number;
  row?: MiniAppTableRow;
  deleted?: boolean;
};

export type MiniAppUndoResult = {
  undone: boolean;
  mutationId: string | null;
  summary: string | null;
  opKind: MiniAppMutationOp['kind'] | null;
};

export type MiniAppDataSnapshot = {
  kv: Record<string, MiniAppJsonValue>;
  tables: Record<string, Omit<MiniAppTableRow, 'table'>[]>;
};

export type MiniAppThemeColorTokens = {
  background: string;
  backgroundSubtle: string;
  foreground: string;
  mutedForeground: string;
  card: string;
  cardForeground: string;
  secondary: string;
  secondaryForeground: string;
  primary: string;
  primaryForeground: string;
  border: string;
  borderSubtle: string;
  destructive: string;
  success: string;
  warning: string;
  info: string;
  radius: string;
};

export type MiniAppThemePayload = {
  colorScheme: 'light' | 'dark';
  tokens: MiniAppThemeColorTokens;
};

export type MiniAppNotifyTone = 'default' | 'success' | 'danger';

export type MiniAppBridgeMethod =
  | 'kv.get'
  | 'kv.set'
  | 'kv.delete'
  | 'kv.list'
  | 'tables.list'
  | 'table.list'
  | 'table.get'
  | 'table.insert'
  | 'table.update'
  | 'table.delete'
  | 'table.clear'
  | 'table.query'
  | 'undo'
  | 'notify';

export type MiniAppBridgeRequest = {
  id: string;
  method: MiniAppBridgeMethod;
  params: MiniAppJsonObject;
};

export type MiniAppBridgeResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: { code: MiniAppErrorCode; message: string } };

export type MiniAppDataChangedNotification = {
  appId: string;
  actor: MiniAppActor;
  kind: 'mutated' | 'undone';
  mutationId: string | null;
  summary: string;
};
