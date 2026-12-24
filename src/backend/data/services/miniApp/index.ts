import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import { application } from '@/backend/core/application/Application';
import type { Database, DbService } from '@/backend/data/db/DbService';
import {
  miniAppTable as apps,
  miniAppInstallationTable as installs,
  type MiniAppInstallationRow,
  miniAppGrantTable as grants,
  miniAppStorageTable as storage,
  miniAppRecordTable as records,
  type MiniAppRow,
} from '@/backend/data/db/schemas';
import {
  MINI_APP_LIMITS,
  MiniAppError,
  resolveLocalizedText,
  parseMiniAppManifest,
  type MiniAppRecord,
  type MiniAppPermissionLeaf,
} from '@/shared/miniApp';

import { readRecords, writeRecords, recordUsage } from '../miniAppRecords';
import { generateOrderKeyBetween } from '../utils/orderKey';

function runtimeKey(installation: { packageKey: string; dataKey: string }) {
  return installation.packageKey + ':' + installation.dataKey;
}

function checkStorageText(value: string) {
  // Native SQLite text bindings truncate strings at a zero byte.
  if (value.includes('\0'))
    throw new MiniAppError('InvalidArgument', 'Storage text cannot contain a null character.');
}

function project(
  { app, installation: i }: { app: MiniAppRow; installation: MiniAppInstallationRow },
  permissions: MiniAppPermissionLeaf[],
) {
  const parsed = parseMiniAppManifest(i.manifestJson);
  const granted = new Set(permissions);
  const record: MiniAppRecord = {
    id: app.appId,
    runtimeKey: runtimeKey(i),
    ...parsed,
    grantedPermissions: [...parsed.requiredPermissions, ...parsed.optionalPermissions].filter((p) =>
      granted.has(p),
    ),
    source:
      i.source === 'url'
        ? { kind: 'url', manifestUrl: i.sourceUrl! }
        : (i.localSourceJson ?? { kind: 'file' }),
    modelSlots: { defaultModelId: i.aiModelId, quickModelId: i.aiQuickModelId },
    pinned: app.status === 'pinned',
    iconDataUrl: i.iconDataUrl,
    packageSizeBytes: i.packageSizeBytes,
    installedAt: app.createdAt,
    updatedAt: app.updatedAt,
    packageUpdatedAt: i.packageUpdatedAt,
    lastOpenedAt: app.lastOpenedAt,
  };
  return {
    record,
    consented: i.consentedDeclaredJson,
    packageKey: i.packageKey,
    dataKey: i.dataKey,
    contentHash: i.contentHash,
  };
}

function installed(db: Database) {
  return db
    .select({ app: apps, installation: installs })
    .from(apps)
    .innerJoin(installs, eq(apps.appId, installs.appId));
}

async function load(db: Database, appId: string) {
  const [row] = await installed(db).where(eq(apps.appId, appId));
  if (!row) return null;
  const permissions = await db.select().from(grants).where(eq(grants.appId, appId));
  return project(
    row,
    permissions.map((g) => g.permission),
  );
}

async function storageUsage(db: Database, appId: string) {
  const [usage] = await db
    .select({
      bytes: sql<number>`coalesce(sum(length(cast(${storage.key} as blob)) + length(cast(${storage.value} as blob))),0)`,
      count: sql<number>`count(*)`,
    })
    .from(storage)
    .where(eq(storage.appId, appId));
  return {
    ...usage!,
    bytesLimit: MINI_APP_LIMITS.storageBytesLimit,
    countLimit: MINI_APP_LIMITS.storageCountLimit,
  };
}

async function clearData(db: Database, appId: string) {
  await db.delete(storage).where(eq(storage.appId, appId));
  await db.delete(records).where(eq(records.appId, appId));
}

export class MiniAppService {
  constructor(private readonly database: () => DbService = () => application.get('DbService')) {}

  async listRecords() {
    return this.database().withReadDb(async (db) => {
      const rows = await installed(db);
      const permissions = new Map<string, MiniAppPermissionLeaf[]>();
      for (const { appId, permission } of await db
        .select({ appId: grants.appId, permission: grants.permission })
        .from(grants)) {
        const existing = permissions.get(appId);
        if (existing) existing.push(permission);
        else permissions.set(appId, [permission]);
      }
      return rows
        .map((row) => project(row, permissions.get(row.app.appId) ?? []).record)
        .sort(
          (a, b) =>
            Number(b.pinned) - Number(a.pinned) ||
            (b.lastOpenedAt ?? b.updatedAt) - (a.lastOpenedAt ?? a.updatedAt),
        );
    });
  }

  private lookup(appId: string) {
    return this.database().withReadDb((db) => load(db, appId));
  }

  async getRecord(appId: string) {
    return (await this.lookup(appId))?.record ?? null;
  }

  async requireInstallation(appId: string) {
    const current = await this.lookup(appId);
    if (!current) throw new MiniAppError('Unavailable', 'MiniApp is not installed.');
    return current;
  }

  publish(
    appId: string,
    build: (current: MiniAppRecord | null) => Omit<MiniAppRecord, 'runtimeKey'>,
    install?: {
      contentHash: string;
      packageKey: string;
      dataKey: string;
      clear: boolean;
      oneTap: boolean;
    },
  ) {
    return this.database().withWriteTx(async (tx) => {
      const old = await load(tx, appId);
      const active = install ?? old;
      if (!active) throw new MiniAppError('Unavailable', 'MiniApp is not installed.');
      const dataKey = old && !install?.clear ? old.dataKey : active.dataKey;
      const next = build(old?.record ?? null);
      if (next.id !== appId || next.manifest.id !== appId)
        throw new MiniAppError('InvalidArgument', 'MiniApp identity changed.');
      const { manifest, source, modelSlots } = next;
      const status = next.pinned ? ('pinned' as const) : ('enabled' as const);
      const catalog = {
        name: resolveLocalizedText(manifest.name, 'en'),
        url: 'cherry-miniapp://' + appId + '/' + manifest.entry,
        status,
        lastOpenedAt: next.lastOpenedAt,
      };
      if (old) {
        await tx.update(apps).set(catalog).where(eq(apps.appId, appId));
      } else {
        const [last] = await tx
          .select({ orderKey: apps.orderKey })
          .from(apps)
          .orderBy(desc(apps.orderKey))
          .limit(1);
        await tx.insert(apps).values({
          appId,
          ...catalog,
          orderKey: generateOrderKeyBetween(last?.orderKey ?? null, null),
        });
      }
      const models = {
        aiModelId: modelSlots.defaultModelId ?? null,
        aiQuickModelId: modelSlots.quickModelId ?? null,
      };
      const previous = old?.record.grantedPermissions ?? [];
      const revoked = previous.filter((p) => !next.grantedPermissions.includes(p));
      const added = next.grantedPermissions.filter((p) => !previous.includes(p));
      if (install) {
        if (
          install.oneTap &&
          (!old || next.requiredPermissions.some((leaf) => !old.consented.includes(leaf)))
        )
          throw new MiniAppError('PermissionDenied', 'This update requires review.');
        const declared = [...next.requiredPermissions, ...next.optionalPermissions];
        const online = source.kind === 'url';
        const row = {
          appId,
          version: manifest.version,
          manifestJson: manifest,
          consentedDeclaredJson: install.oneTap
            ? declared.filter((p) => old?.consented.includes(p))
            : declared,
          contentHash: install.contentHash,
          packageKey: install.packageKey,
          dataKey,
          source: online ? ('url' as const) : ('file' as const),
          sourceUrl: online ? source.manifestUrl : null,
          sourceOrigin: online ? new URL(manifest.update?.url ?? source.manifestUrl).origin : null,
          sourceOriginCn:
            online && manifest.update?.urlCn ? new URL(manifest.update.urlCn).origin : null,
          localSourceJson: online ? null : source,
          ...models,
          iconDataUrl: next.iconDataUrl ?? null,
          packageSizeBytes: next.packageSizeBytes,
          packageUpdatedAt: next.packageUpdatedAt ?? next.installedAt,
        };
        await tx
          .insert(installs)
          .values(row)
          .onConflictDoUpdate({ target: installs.appId, set: row });
        if (install.clear) await clearData(tx, appId);
      } else if (old) {
        if (old.record.modelSlots !== modelSlots)
          await tx.update(installs).set(models).where(eq(installs.appId, appId));
        if (added.some((p) => !old.consented.includes(p)))
          await tx
            .update(installs)
            .set({ consentedDeclaredJson: [...new Set([...old.consented, ...added])] })
            .where(eq(installs.appId, appId));
      }
      if (revoked.length)
        await tx
          .delete(grants)
          .where(and(eq(grants.appId, appId), inArray(grants.permission, revoked)));
      if (added.length)
        await tx
          .insert(grants)
          .values(
            added.map((permission) => ({ appId, permission, grantedVersion: manifest.version })),
          );
      return {
        next: { ...next, runtimeKey: runtimeKey({ packageKey: active.packageKey, dataKey }) },
        old,
      };
    });
  }

  reset(appId: string, newDataKey?: string) {
    return this.database().withWriteTx(async (tx) => {
      const current = await load(tx, appId);
      if (!current) return null;
      if (newDataKey) {
        await clearData(tx, appId);
        await tx.update(installs).set({ dataKey: newDataKey }).where(eq(installs.appId, appId));
      } else {
        await tx.delete(apps).where(eq(apps.appId, appId));
      }
      return current;
    });
  }

  private writeData<T>(signal: AbortSignal | undefined, operation: (tx: Database) => Promise<T>) {
    return this.database().withWriteTx(async (tx) => {
      signal?.throwIfAborted();
      const result = await operation(tx);
      signal?.throwIfAborted();
      return result;
    });
  }

  async storageGet(appId: string, key: string) {
    checkStorageText(key);
    return this.database().withReadDb(async (db) => {
      const [row] = await db
        .select({ value: storage.value })
        .from(storage)
        .where(and(eq(storage.appId, appId), eq(storage.key, key)));
      return { value: row?.value ?? null };
    });
  }

  storageSet(appId: string, key: string, value: string, signal?: AbortSignal) {
    checkStorageText(key);
    checkStorageText(value);
    if (!key || new TextEncoder().encode(key).length > MINI_APP_LIMITS.storageKeyMaxLength)
      throw new MiniAppError('InvalidArgument', 'Invalid storage key.');
    if (new TextEncoder().encode(value).length > MINI_APP_LIMITS.storageValueMaxBytes)
      throw new MiniAppError('QuotaExceeded', 'Storage value exceeds 1 MiB.');
    return this.writeData(signal, async (tx) => {
      await tx
        .insert(storage)
        .values({ appId, key, value })
        .onConflictDoUpdate({ target: [storage.appId, storage.key], set: { value } });
      const current = await storageUsage(tx, appId);
      if (current.count > current.countLimit || current.bytes > current.bytesLimit)
        throw new MiniAppError('QuotaExceeded', 'Storage limit exceeded.');
      return { ok: true };
    });
  }

  storageDelete(appId: string, key: string, signal?: AbortSignal) {
    checkStorageText(key);
    return this.writeData(signal, async (tx) => {
      await tx.delete(storage).where(and(eq(storage.appId, appId), eq(storage.key, key)));
      return { ok: true };
    });
  }

  storageKeys(appId: string) {
    return this.database().withReadDb(async (db) => {
      const rows = await db
        .select({ key: storage.key })
        .from(storage)
        .where(eq(storage.appId, appId))
        .orderBy(storage.key);
      return { keys: rows.map((r) => r.key) };
    });
  }

  storageUsage(appId: string) {
    return this.database().withReadDb((db) => storageUsage(db, appId));
  }
  recordUsage(appId: string) {
    return this.database().withReadDb((db) => recordUsage(db, appId));
  }
  readRecords(appId: string, method: string, params: unknown) {
    return this.database().withReadDb((db) => readRecords(db, appId, method, params));
  }
  writeRecords(appId: string, method: string, params: unknown, signal?: AbortSignal) {
    return this.writeData(signal, (db) => writeRecords(db, appId, method, params));
  }
}
