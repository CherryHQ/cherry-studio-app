import { loggerService } from '@logger';
import { and, eq, inArray } from 'drizzle-orm';

import { BaseService, DependsOn, Injectable } from '@/backend/core/lifecycle';
import type { Database, DbService } from '@/backend/data/db/DbService';
import { DEFAULT_PREFERENCE_SCOPE, preferenceTable } from '@/backend/data/db/schemas';
import { SPEECH_PLAYBACK_RATE_PREFERENCE } from '@/shared/contracts/voice';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import { editionCapabilities } from '@/shared/data/managedPolicy';
import {
  ENTERPRISE_DEFAULT_MODEL_KEYS,
  type EnterpriseDefaultModels,
  getDefaultValue,
  getPreferenceKeys,
  isPreferenceKey,
  normalizePreferenceValue,
  PreferenceDefaults,
  type PreferenceClient,
  type PreferenceSchema,
  type PreferenceKeyType,
  type PreferenceUpdateOptions,
} from '@/shared/data/preference';

type PreferenceListener = () => void;
type PreferenceValue = PreferenceSchema[PreferenceKeyType];
type PreferenceUpdates<K extends PreferenceKeyType = PreferenceKeyType> = Partial<
  Pick<PreferenceSchema, K>
>;
type PreferenceRawResult<K extends PreferenceKeyType> = {
  [P in K]: PreferenceSchema[P];
};
type PreferenceMapping = Record<string, PreferenceKeyType>;
type PreferenceMappedResult<T extends PreferenceMapping> = {
  [P in keyof T]: PreferenceSchema[T[P]];
};
type PreferenceUpdateMap = Partial<Record<PreferenceKeyType, PreferenceValue>>;

const logger = loggerService.withContext('PreferenceService');

const defaultUpdateOptions: PreferenceUpdateOptions = {
  optimistic: true,
};

/**
 * Mobile PreferenceService providing cached access to SQLite-backed preferences.
 *
 * Features:
 * - In-memory cache initialized from defaults and database values
 * - Optimistic and pessimistic update strategies
 * - Batch operations for multiple preferences
 * - Integration with React's useSyncExternalStore
 */
@Injectable('PreferenceService')
@DependsOn(['DbService'])
export class PreferenceService extends BaseService implements PreferenceClient {
  private cache: PreferenceUpdateMap = { ...PreferenceDefaults };
  private listeners = new Map<PreferenceKeyType, Set<PreferenceListener>>();
  private updateTail: Promise<void> = Promise.resolve();
  private inFlightOptimistic = new Map<
    PreferenceKeyType,
    { rollback: PreferenceValue | undefined }
  >();

  constructor(private readonly dbService: DbService) {
    super();
  }

  /**
   * Loads every stored preference into the cache. This is a `Gate` service
   * because first paint reads theme, font size, and language straight out of
   * that cache — see `initializeAppRuntime`.
   */
  protected override async onInit() {
    this.cache = { ...PreferenceDefaults };
    this.inFlightOptimistic.clear();

    const rows = await this.dbService.withReadDb((db) =>
      db
        .select({
          key: preferenceTable.key,
          value: preferenceTable.value,
        })
        .from(preferenceTable)
        .where(eq(preferenceTable.scope, DEFAULT_PREFERENCE_SCOPE)),
    );

    for (const row of rows) {
      if (isPreferenceKey(row.key)) {
        this.cache[row.key] = normalizePreferenceValue(row.key, row.value);
      }
    }
  }

  async get<K extends PreferenceKeyType>(key: K): Promise<PreferenceSchema[K]> {
    return this.getCachedValue(key) ?? getDefaultValue(key);
  }

  getCachedValue<K extends PreferenceKeyType>(key: K): PreferenceSchema[K] | undefined {
    return this.cache[key] as PreferenceSchema[K] | undefined;
  }

  readCached<K extends PreferenceKeyType>(key: K): PreferenceSchema[K] {
    return this.getCachedValue(key) ?? getDefaultValue(key);
  }

  async getMultipleRaw<K extends PreferenceKeyType>(
    keys: readonly K[],
  ): Promise<PreferenceRawResult<K>> {
    return this.getMultipleRawCached(keys);
  }

  getMultipleRawCached<K extends PreferenceKeyType>(keys: readonly K[]): PreferenceRawResult<K> {
    const result = {} as PreferenceRawResult<K>;

    for (const key of keys) {
      result[key] = this.getCachedValue(key) ?? getDefaultValue(key);
    }

    return result;
  }

  getMultiple<T extends PreferenceMapping>(mapping: T): PreferenceMappedResult<T> {
    return this.getMultipleCached(mapping);
  }

  getMultipleCached<T extends PreferenceMapping>(mapping: T): PreferenceMappedResult<T> {
    const result = {} as PreferenceMappedResult<T>;

    for (const name of Object.keys(mapping) as (keyof T)[]) {
      const key = mapping[name];
      result[name] = this.getCachedValue(key) ?? getDefaultValue(key);
    }

    return result;
  }

  getAll(): PreferenceSchema {
    return {
      ...PreferenceDefaults,
      ...this.cache,
    } as PreferenceSchema;
  }

  async set<K extends PreferenceKeyType>(
    key: K,
    value: PreferenceSchema[K],
    options: PreferenceUpdateOptions = defaultUpdateOptions,
  ) {
    await this.setMultiple({ [key]: value } as PreferenceUpdates<K>, options);
  }

  private async readStored<K extends PreferenceKeyType>(
    db: Database,
    keys: readonly K[],
  ): Promise<Pick<PreferenceSchema, K>> {
    const rows = await db
      .select({ key: preferenceTable.key, value: preferenceTable.value })
      .from(preferenceTable)
      .where(
        and(
          eq(preferenceTable.scope, DEFAULT_PREFERENCE_SCOPE),
          inArray(preferenceTable.key, [...keys]),
        ),
      );
    const stored = new Map(rows.map((row) => [row.key, row.value]));
    return Object.fromEntries(
      keys.map((key) => [
        key,
        stored.has(key) ? normalizePreferenceValue(key, stored.get(key)) : getDefaultValue(key),
      ]),
    ) as Pick<PreferenceSchema, K>;
  }

  /** Pending optimistic UI changes are not a receipt for an Agent write. */
  async getCommitted<K extends PreferenceKeyType>(keys: readonly K[]) {
    await this.updateTail;
    return this.dbService.withReadDb((db) => this.readStored(db, keys));
  }

  private assertEditable(updates: PreferenceUpdateMap) {
    // The organization owns an enterprise profile's default models; only its sync writes them.
    if (
      !editionCapabilities().modelSettings &&
      ENTERPRISE_DEFAULT_MODEL_KEYS.some((key) => updates[key] !== undefined)
    ) {
      throw DataApiErrorFactory.invalidOperation(
        'preference.set',
        'managed by the enterprise server',
      );
    }
  }

  async setIfUnchanged<K extends PreferenceKeyType>(
    updates: PreferenceUpdates<K>,
    expected: PreferenceUpdates<K>,
  ) {
    const keys = this.getUpdateKeys(updates as PreferenceUpdateMap);
    if (!keys.length || keys.some((key) => !Object.hasOwn(expected, key)))
      throw DataApiErrorFactory.conflict('Missing expected values.');
    const run = this.updateTail.then(async () => {
      const values = updates as PreferenceUpdateMap;
      this.assertEditable(values);
      await this.dbService.withWriteTx(async (tx) => {
        const saved = await this.readStored(tx, keys);
        for (const key of keys) {
          if (!isPreferenceValueEqual(saved[key], (expected as PreferenceUpdateMap)[key]))
            throw DataApiErrorFactory.conflict('Preference changed.');
          if (!isPreferenceValueEqual(normalizePreferenceValue(key, values[key]), values[key]))
            throw DataApiErrorFactory.validation({ [key]: ['Unsupported selection'] });
        }
        for (const key of keys) {
          if (!isPreferenceValueEqual(saved[key], values[key])) {
            await this.writeInTx(tx, key, values[key] as PreferenceValue);
          }
        }
      });
      this.applyUpdates(values, this.getChangedKeys(values));
    });
    this.updateTail = run.catch(() => {});
    return run;
  }

  async setMultiple<K extends PreferenceKeyType>(
    updates: PreferenceUpdates<K>,
    options: PreferenceUpdateOptions = defaultUpdateOptions,
  ) {
    this.assertEditable(updates as PreferenceUpdateMap);
    await this.enqueueUpdate(updates as PreferenceUpdateMap, options);
  }

  /**
   * Enterprise projection writes these three defaults in its own resource transaction.
   * Invoke the returned cache publication only after that transaction commits.
   */
  async writeEnterpriseDefaults(
    tx: Database,
    defaults: EnterpriseDefaultModels,
  ): Promise<() => void> {
    for (const key of ENTERPRISE_DEFAULT_MODEL_KEYS) {
      const value = defaults[key];
      // react-doctor-disable-next-line async-await-in-loop -- one SQLite write transaction
      await tx
        .insert(preferenceTable)
        .values({ key, scope: DEFAULT_PREFERENCE_SCOPE, value })
        .onConflictDoUpdate({
          target: [preferenceTable.scope, preferenceTable.key],
          set: { value },
        });
    }
    return () => this.applyUpdates(defaults, this.getChangedKeys(defaults));
  }

  /**
   * Writes one preference inside the caller's write transaction.
   * Invoke the returned cache publication only after that transaction commits.
   */
  async writeInTx<K extends PreferenceKeyType>(
    tx: Database,
    key: K,
    value: PreferenceSchema[K],
  ): Promise<() => void> {
    if (
      !editionCapabilities().modelSettings &&
      ENTERPRISE_DEFAULT_MODEL_KEYS.some((entry) => entry === key)
    ) {
      throw DataApiErrorFactory.invalidOperation(
        'preference.set',
        'managed by the enterprise server',
      );
    }
    const storedValue = normalizePreferenceValue(key, value);
    await tx
      .insert(preferenceTable)
      .values({ key, scope: DEFAULT_PREFERENCE_SCOPE, value: storedValue })
      .onConflictDoUpdate({
        target: [preferenceTable.scope, preferenceTable.key],
        set: { value: storedValue },
      });
    const updates = { [key]: storedValue } as PreferenceUpdateMap;
    return () => {
      const inFlight = this.inFlightOptimistic.get(key);
      if (inFlight) {
        inFlight.rollback = storedValue;
        return;
      }
      this.applyUpdates(updates, this.getChangedKeys(updates));
    };
  }

  subscribeChange<K extends PreferenceKeyType>(key: K) {
    return (listener: PreferenceListener) => {
      const listeners = this.listeners.get(key) ?? new Set<PreferenceListener>();
      listeners.add(listener);
      this.listeners.set(key, listeners);

      return () => {
        listeners.delete(listener);

        if (listeners.size === 0) {
          this.listeners.delete(key);
        }
      };
    };
  }

  private enqueueUpdate(updates: PreferenceUpdateMap, options: PreferenceUpdateOptions) {
    const run = this.updateTail.then(() => this.runUpdate(updates, options));
    this.updateTail = run.catch(() => {});

    return run;
  }

  private async runUpdate(updates: PreferenceUpdateMap, options: PreferenceUpdateOptions) {
    let normalizedUpdates: PreferenceUpdateMap | undefined;
    for (const key of this.getUpdateKeys(updates)) {
      const raw = updates[key];
      const normalized = normalizePreferenceValue(key, raw);
      if (!isPreferenceValueEqual(raw, normalized)) {
        normalizedUpdates ??= { ...updates };
        normalizedUpdates[key] = normalized;
      }
    }
    updates = normalizedUpdates ?? updates;
    const keys = this.getChangedKeys(updates);

    if (keys.length === 0) {
      return;
    }

    // Live audio follows the committed rate, including in batches with optimistic UI keys.
    const isOptimistic = (key: PreferenceKeyType) =>
      options.optimistic && key !== SPEECH_PLAYBACK_RATE_PREFERENCE;
    const optimisticKeys = keys.filter(isOptimistic);

    for (const key of optimisticKeys) {
      this.inFlightOptimistic.set(key, { rollback: this.readCached(key) });
    }
    this.applyUpdates(updates, optimisticKeys);

    try {
      await this.persistUpdates(updates, keys);

      for (const key of optimisticKeys) {
        this.inFlightOptimistic.delete(key);
      }
      this.applyUpdates(
        updates,
        keys.filter((key) => !isOptimistic(key)),
      );
    } catch (error) {
      const rollbackValues: PreferenceUpdateMap = {};
      for (const key of optimisticKeys) {
        rollbackValues[key] = this.inFlightOptimistic.get(key)?.rollback;
        this.inFlightOptimistic.delete(key);
      }
      this.restoreValues(rollbackValues, optimisticKeys);

      throw error;
    }
  }

  private getUpdateKeys(updates: PreferenceUpdateMap) {
    return getPreferenceKeys().filter((key) => key in updates && updates[key] !== undefined);
  }

  private getChangedKeys(updates: PreferenceUpdateMap) {
    return this.getUpdateKeys(updates).filter((key) => {
      const value = updates[key] as PreferenceValue;
      const currentValue = this.getCachedValue(key) ?? getDefaultValue(key);

      return !isPreferenceValueEqual(currentValue, value);
    });
  }

  private applyUpdates(updates: PreferenceUpdateMap, keys: PreferenceKeyType[]) {
    for (const key of keys) {
      this.cache[key] = updates[key];
    }

    this.notify(keys);
  }

  private restoreValues(values: PreferenceUpdateMap, keys: PreferenceKeyType[]) {
    for (const key of keys) {
      this.cache[key] = values[key];
    }

    this.notify(keys);
  }

  private async persistUpdates(updates: PreferenceUpdateMap, keys: PreferenceKeyType[]) {
    await this.dbService.withWriteTx(async (tx) => {
      for (const key of keys) {
        const value = updates[key] as PreferenceValue;

        // react-doctor-disable-next-line async-await-in-loop -- expo-sqlite 写事务内本质串行，并行化无收益
        await tx
          .insert(preferenceTable)
          .values({ key, scope: DEFAULT_PREFERENCE_SCOPE, value })
          .onConflictDoUpdate({
            target: [preferenceTable.scope, preferenceTable.key],
            set: { value },
          });
      }
    });
  }

  private notify(keys: PreferenceKeyType[]) {
    for (const key of keys) {
      const listeners = this.listeners.get(key);

      if (!listeners) {
        continue;
      }

      for (const listener of listeners) {
        try {
          listener();
        } catch (error) {
          // Observers cannot turn a committed preference write into a failed update.
          logger.warn('Preference listener failed', error as Error);
        }
      }
    }
  }
}

function isPreferenceValueEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }

  if (!isComparableObject(left) || !isComparableObject(right)) {
    return false;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }

    return left.every((item, index) => isPreferenceValueEqual(item, right[index]));
  }

  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();

  if (leftKeys.length !== rightKeys.length) {
    return false;
  }

  return leftKeys.every(
    (key, index) =>
      key === rightKeys[index] &&
      isPreferenceValueEqual(
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key],
      ),
  );
}

function isComparableObject(value: unknown): value is Record<string, unknown> | unknown[] {
  return typeof value === 'object' && value !== null;
}
