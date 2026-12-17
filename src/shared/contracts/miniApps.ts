import {
  MINI_APP_BADGE_TONES,
  MINI_APP_ICON_IDS,
  type MiniAppActor,
  type MiniAppBadgeTone,
  type MiniAppBridgeRequest,
  type MiniAppBridgeResponse,
  type MiniAppIconId,
  type MiniAppMutationExecutionResult,
  type MiniAppMutationLogEntry,
  type MiniAppMutationOp,
  type MiniAppNotifyTone,
  type MiniAppQueryRequest,
  type MiniAppQueryResult,
  type MiniAppRecord,
  type MiniAppUndoResult,
  type MiniAppVersionSummary,
} from '@cherrystudio/mini-apps';
import * as z from 'zod';

export type MiniAppDetail = {
  app: MiniAppRecord;
  html: string;
  versions: MiniAppVersionSummary[];
};

export type SaveMiniAppFromFileInput = {
  fileEntryId: string;
  existingAppId?: string;
  name?: string;
  description?: string;
  icon?: MiniAppIconId;
  tone?: MiniAppBadgeTone;
  pinnedToMore?: boolean;
  summary?: string;
};

export type SaveMiniAppHtmlInput = {
  html: string;
  existingAppId?: string;
  sourceFileEntryId?: string | null;
  sourceFilename?: string | null;
  name?: string;
  description?: string;
  icon?: MiniAppIconId;
  tone?: MiniAppBadgeTone;
  pinnedToMore?: boolean;
  summary?: string;
};

export type UpdateMiniAppMetadataInput = {
  name?: string;
  description?: string;
  icon?: MiniAppIconId;
  tone?: MiniAppBadgeTone;
  pinnedToMore?: boolean;
};

export type MiniAppExportResult = {
  filename: string;
  content: string;
};

export type MiniAppBridgeHandleResult = {
  response: MiniAppBridgeResponse;
  notify?: { message: string; tone: MiniAppNotifyTone };
};

export type MiniAppChangeEvent = {
  appId: string;
  kind: 'saved' | 'metadata' | 'version' | 'deleted' | 'data-mutated' | 'data-undone';
  actor?: MiniAppActor;
  mutationId?: string | null;
  summary?: string;
};

export const MiniAppMutationOpKindSchema = z.enum([
  'kv.set',
  'kv.delete',
  'table.insert',
  'table.update',
  'table.delete',
  'table.clear',
]);

/** Structured receipt returned by `miniapp_mutate` and rendered directly in chat with one-tap undo. */
export const MiniAppMutationToolResultSchema = z.strictObject({
  status: z.literal('ok'),
  appId: z.string().min(1),
  appName: z.string().min(1),
  appIcon: z.enum(MINI_APP_ICON_IDS),
  appTone: z.enum(MINI_APP_BADGE_TONES),
  mutationId: z.string().min(1).nullable(),
  opKind: MiniAppMutationOpKindSchema,
  summary: z.string(),
  affectedCount: z.number().int().nonnegative(),
  undoable: z.boolean(),
  table: z.string().optional(),
  rowId: z.string().optional(),
  key: z.string().optional(),
});

export type MiniAppMutationToolResult = z.infer<typeof MiniAppMutationToolResultSchema>;

export const MiniAppUndoToolResultSchema = z.strictObject({
  status: z.literal('ok'),
  appId: z.string().min(1),
  appName: z.string().min(1),
  undone: z.boolean(),
  mutationId: z.string().min(1).nullable(),
  summary: z.string().nullable(),
  opKind: MiniAppMutationOpKindSchema.nullable(),
});

export type MiniAppUndoToolResult = z.infer<typeof MiniAppUndoToolResultSchema>;

export interface MiniAppsModule {
  list(options?: { pinnedOnly?: boolean; search?: string }): Promise<MiniAppRecord[]>;
  get(appId: string): Promise<MiniAppDetail | null>;
  findBySourceFile(fileEntryId: string): Promise<MiniAppRecord | null>;
  saveFromFile(input: SaveMiniAppFromFileInput): Promise<MiniAppRecord>;
  saveHtml(input: SaveMiniAppHtmlInput): Promise<MiniAppRecord>;
  updateMetadata(appId: string, patch: UpdateMiniAppMetadataInput): Promise<MiniAppRecord>;
  setPinned(appId: string, pinned: boolean): Promise<MiniAppRecord>;
  listVersions(appId: string): Promise<MiniAppVersionSummary[]>;
  getVersionHtml(appId: string, version: number): Promise<string | null>;
  restoreVersion(appId: string, version: number): Promise<MiniAppRecord>;
  delete(appId: string): Promise<boolean>;
  queryData(appId: string, request: MiniAppQueryRequest): Promise<MiniAppQueryResult>;
  mutateData(
    appId: string,
    op: MiniAppMutationOp,
    meta: { actor: MiniAppActor; summary?: string },
  ): Promise<MiniAppMutationExecutionResult>;
  listMutations(appId: string, limit?: number): Promise<MiniAppMutationLogEntry[]>;
  undoMutation(
    appId: string,
    mutationId?: string,
    actor?: MiniAppActor,
  ): Promise<MiniAppUndoResult>;
  handleBridgeRequest(
    appId: string,
    request: MiniAppBridgeRequest,
  ): Promise<MiniAppBridgeHandleResult>;
  exportArchive(appId: string, options?: { includeData?: boolean }): Promise<MiniAppExportResult>;
  importArchive(rawJson: string): Promise<MiniAppRecord>;
  subscribe(listener: (event: MiniAppChangeEvent) => void): () => void;
}
