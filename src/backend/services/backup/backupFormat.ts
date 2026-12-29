import * as z from 'zod';

import {
  BACKUP_FLAT_RESOURCE_DIRECTORIES,
  DURABLE_STORAGE_RESOURCES,
} from '@/backend/data/storage/manifest';
import { BackupError } from '@/shared/contracts/backup';
import { AgentIdSchema } from '@/shared/data/types/agent';
import { isMiniAppDataFilename } from '@/shared/miniApp';

const FLAT_RESOURCE_PREFIX_PATTERN = Object.keys(BACKUP_FLAT_RESOURCE_DIRECTORIES)
  .map((prefix) => prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');
const SKILLS_PREFIX_PATTERN = DURABLE_STORAGE_RESOURCES.skills.backup.prefix.replace(
  /[.*+?^${}()|[\]\\]/g,
  '\\$&',
);
const SKILL_PATH_PATTERN = new RegExp(
  `^${SKILLS_PREFIX_PATTERN}\\/[a-z0-9]+(?:-[a-z0-9]+)*\\/[0-9a-f]{64}\\/(?:[^/\\\\\\x00-\\x1f]+\\/)*[^/\\\\\\x00-\\x1f]+$`,
);
const FLAT_RESOURCE_PATH_PATTERN = new RegExp(
  `^(?:${FLAT_RESOURCE_PREFIX_PATTERN})\\/[^/\\\\\\x00-\\x1f]+$`,
);

export const BACKUP_LIMITS = {
  archiveBytes: 1024 * 1024 * 1024,
  expandedBytes: 1024 * 1024 * 1024,
  entries: 10_000,
  manifestBytes: 4 * 1024 * 1024,
} as const;

const HashSchema = z.string().regex(/^[0-9a-f]{64}$/);
const CountSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
// v2 was an experimental paired-database format and must remain unsupported.
export const BACKUP_FORMAT_VERSION = 5;
export const BackupManifestSchema = z.strictObject({
  product: z.literal('cherry-mobile'),
  formatVersion: z.union([
    z.literal(1),
    z.literal(3),
    z.literal(4),
    z.literal(BACKUP_FORMAT_VERSION),
  ]),
  id: z.string().uuid(),
  createdAt: z.string().datetime(),
  appVersion: z.string().min(1).max(100),
  platform: z.enum(['ios', 'android']),
  migrations: z
    .array(z.strictObject({ when: CountSchema, sha256: HashSchema }))
    .min(1)
    .max(1000),
  counts: z.strictObject({
    sessions: CountSchema,
    messages: CountSchema,
    files: CountSchema,
    pluginConnections: CountSchema,
  }),
  entries: z
    .array(z.strictObject({ path: z.string().max(512), size: CountSchema, sha256: HashSchema }))
    .min(1)
    .max(BACKUP_LIMITS.entries),
});
export type BackupManifest = z.infer<typeof BackupManifestSchema>;

export const MINI_APP_PREFIX = DURABLE_STORAGE_RESOURCES.miniApps.backup.prefix;
export const AGENT_MEMORY_PREFIX = DURABLE_STORAGE_RESOURCES.agentMemory.backup.prefix;
const keySchema = z.uuidv4().lowercase();

function isAgentMemoryPath(path: string) {
  const parts = path.split('/');
  if (parts.length !== 3 || parts[0] !== AGENT_MEMORY_PREFIX) return false;
  const agentId = parts[1];
  return Boolean(agentId && AgentIdSchema.safeParse(agentId).success && parts[2] === 'MEMORY.md');
}

function isMiniAppPath(path: string) {
  const [prefix, kind, key, name, ...rest] = path.split('/');
  if (prefix !== MINI_APP_PREFIX || !key || rest.length) return false;
  if (kind === 'packages')
    return (
      name === undefined &&
      key.endsWith('.miniapp') &&
      keySchema.safeParse(key.slice(0, -8)).success
    );
  return (
    kind === 'data' &&
    keySchema.safeParse(key).success &&
    name !== undefined &&
    isMiniAppDataFilename(name)
  );
}

export function assertBackupPath(path: string): void {
  const allowed =
    path === 'manifest.json' ||
    path === 'database/cherry.db' ||
    path === 'ssh/profiles.json' ||
    SKILL_PATH_PATTERN.test(path) ||
    isMiniAppPath(path) ||
    isAgentMemoryPath(path) ||
    FLAT_RESOURCE_PATH_PATTERN.test(path);
  if (
    !allowed ||
    path.split('/').some((part) => part === '.') ||
    path.includes('..') ||
    path.includes(':') ||
    path.length > 512
  ) {
    throw new BackupError('invalid', 'Unsafe archive path.');
  }
}

export function validateManifest(value: unknown): BackupManifest {
  if (
    typeof value === 'object' &&
    value !== null &&
    (('product' in value && value.product !== 'cherry-mobile') ||
      ('formatVersion' in value &&
        value.formatVersion !== 1 &&
        value.formatVersion !== 3 &&
        value.formatVersion !== 4 &&
        value.formatVersion !== BACKUP_FORMAT_VERSION))
  ) {
    throw new BackupError('incompatible');
  }
  const parsed = BackupManifestSchema.safeParse(value);
  if (!parsed.success) throw new BackupError('invalid');
  const manifest = parsed.data;
  const paths = new Set<string>();
  let size = 0;
  for (const entry of manifest.entries) {
    assertBackupPath(entry.path);
    if (manifest.formatVersion < 4 && entry.path.startsWith(MINI_APP_PREFIX + '/'))
      throw new BackupError('invalid');
    if (manifest.formatVersion < 5 && entry.path.startsWith(AGENT_MEMORY_PREFIX + '/'))
      throw new BackupError('invalid');
    const key = entry.path.toLowerCase();
    if (key === 'manifest.json' || paths.has(key)) throw new BackupError('invalid');
    paths.add(key);
    size += entry.size;
  }
  if (size > BACKUP_LIMITS.expandedBytes) throw new BackupError('too-large');
  if (!paths.has('database/cherry.db')) throw new BackupError('invalid');
  return manifest;
}
