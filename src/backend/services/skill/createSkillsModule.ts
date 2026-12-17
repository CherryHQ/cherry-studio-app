/**
 * The Skills workflow owner: discovery, inspection, managed
 * installation, update, and removal. Library reads and Agent bindings stay in
 * the Data API; per-turn scope resolution for the Agent Host lives beside it
 * in `skillScope.ts` and reads the same facts.
 */

import { Emitter } from '@/backend/core/lifecycle/event';
import type {
  SkillAvailabilityReader,
  SkillInstructionReader,
} from '@/backend/data/api/handlers/skills';
import type { Database } from '@/backend/data/db/DbService';
import type {
  AgentGlobalSkillService,
  SkillInstallRecord,
} from '@/backend/data/services/AgentGlobalSkillService';
import {
  type InstallSkillInput,
  type AdaptSkillInput,
  type SkillInspection,
  type SkillsModule,
  SkillsError,
  type SkillUpdateResult,
} from '@/shared/contracts/skills';
import { ErrorCode, isDataApiError } from '@/shared/data/api/errors';
import {
  BUILT_IN_OFFICE_SKILL_NAME,
  BUILT_IN_HTML_SKILL_NAME,
  BUILT_IN_SKILL_NAMES,
  type BuiltInSkillName,
  type Skill,
  type SkillCandidate,
} from '@/shared/data/types/skill';
import { cherryinSkillUrl, parseCherryinSkillUrl } from '@/shared/utils/cherryinSkills';

import { cherryHtmlFiles } from './cherryHtml';
import { cherryOfficeFiles } from './cherryOffice';
import { adaptSkillPackage } from './skillAdaptation';
import type { SkillCollectionArchive } from './skillArchive';
import { authorSkillPackage } from './skillAuthoring';
import {
  deriveSkillProfile,
  evaluateSkillLimitations,
  formatSkillInstructions,
} from './skillCompatibility';
import type { SkillMarketplace } from './skillMarketplace';
import {
  computeContentHash,
  decodeUtf8,
  parseSkillEntry,
  validateSkillPackage,
  type SkillPackageFiles,
  type ValidatedSkillPackage,
} from './skillPackage';
import {
  installedSkillLocator,
  type SkillSourceAdapter,
  type SkillSourceCandidate,
} from './skillSources';
import type { SkillStorage } from './skillStorage';

const CANDIDATE_TTL_MS = 30 * 60 * 1000;
const CANDIDATE_MAX_BYTES = 64 * 1024 * 1024;

export type SkillsModuleDependencies = {
  marketplace: SkillMarketplace;
  db: { withWriteTx<T>(fn: (tx: Database) => Promise<T>): Promise<T> };
  skills: AgentGlobalSkillService;
  storage: SkillStorage;
  sources: {
    github: SkillSourceAdapter & {
      resolveUrl(url: string, signal?: AbortSignal): Promise<SkillSourceCandidate>;
    };
    cherryin?: SkillSourceAdapter;
  };
  agentExists(agentId: string): Promise<boolean>;
  readAuthor(): Promise<string>;
  suggestions: {
    read(): readonly string[];
    write(names: string[]): Promise<void>;
  };
};

type CandidateGroup = {
  candidates: Map<string, SkillSourceCandidate>;
  archive?: SkillCollectionArchive;
  expiresAt: number;
};

/** Only the Host receives this capability. The offer captures both Agent and revision. */
export type BuiltInSkillOffer = {
  name: BuiltInSkillName;
  id: string;
  contentHash: string;
  checkLibrary: boolean;
  /** Preflight exposes only the size of the pinned app-owned entry. */
  instructionLength(): Promise<number | null>;
  claim(signal: AbortSignal): Promise<boolean>;
  enable(signal: AbortSignal): Promise<boolean>;
};

export type AgentSkillWorkflow = SkillsModule & {
  getBuiltInOffer(agentId: string, name: BuiltInSkillName): Promise<BuiltInSkillOffer | null>;
};

export type SkillsBackend = AgentSkillWorkflow & {
  availability: SkillAvailabilityReader;
  instructionReader: SkillInstructionReader;
  /** Reconcile storage and provision app content before installations or Agent turns. */
  reconcileStorage(): Promise<void>;
};

export function createSkillsModule(deps: SkillsModuleDependencies): SkillsBackend {
  const candidateGroups = new Map<string, CandidateGroup>();
  const changes = new Emitter<void>();
  // Concurrent turns can prepare the same offer before either asks.
  let claimingSuggestion = false;

  async function prepareAdaptation(input: AdaptSkillInput, signal?: AbortSignal) {
    const skill = await deps.skills.getById(input.skillId);
    if (skill.source !== 'marketplace' || !skill.isEnabled)
      throw new SkillsError(
        'source-invalid',
        'Only enabled, installed external Skills can be adapted.',
      );
    if (skill.contentHash !== input.expectedContentHash)
      throw new SkillsError(
        'content-changed',
        'The local Skill changed. Read it and review a new proposal.',
      );
    const files = new Map<string, Uint8Array>();
    for (const { path } of skill.manifest) {
      signal?.throwIfAborted();
      const bytes = await deps.storage.readFile(skill, path);
      if (!bytes)
        throw new SkillsError('storage-unavailable', 'The installed package could not be read.');
      files.set(path, bytes);
    }
    const adapted = await adaptSkillPackage(files, skill.name, input.changes);
    // Detect damaged files before replacing the current accepted package.
    const original = await validateSkillPackage(files, { expectedName: skill.name });
    signal?.throwIfAborted();
    if (!original.ok || original.package.contentHash !== skill.contentHash)
      throw new SkillsError('package-invalid', 'The installed package failed its integrity check.');
    return { skill, ...adapted, previousInstructions: original.package.instructions };
  }

  function remember(resolved: readonly SkillSourceCandidate[]) {
    const now = Date.now();
    for (const [key, group] of candidateGroups) {
      if (group.expiresAt <= now) candidateGroups.delete(key);
    }
    const batch = new Set<string>();
    for (const candidate of resolved) {
      const member = candidate.archiveMember;
      const key = member?.key ?? candidate.candidateId;
      const group = candidateGroups.get(key) ?? {
        candidates: new Map<string, SkillSourceCandidate>(),
        archive: member?.archive,
        expiresAt: now + CANDIDATE_TTL_MS,
      };
      if (member && group.archive) member.archive = group.archive;
      group.candidates.set(candidate.candidateId, candidate);
      if (batch.has(key)) continue;
      batch.add(key);
      group.expiresAt = now + CANDIDATE_TTL_MS;
      candidateGroups.delete(key);
      candidateGroups.set(key, group);
    }

    let bytes = 0;
    for (const group of candidateGroups.values()) bytes += group.archive?.byteLength ?? 0;
    // All groups touched by this resolution are newest and stay live as a batch.
    for (const [key, group] of candidateGroups) {
      if (candidateGroups.size <= 256 && bytes <= CANDIDATE_MAX_BYTES) break;
      if (batch.has(key)) break;
      candidateGroups.delete(key);
      bytes -= group.archive?.byteLength ?? 0;
    }
  }

  function requireCandidate(candidateId: string): SkillSourceCandidate {
    const now = Date.now();
    for (const [key, group] of candidateGroups) {
      if (group.expiresAt <= now) {
        candidateGroups.delete(key);
        continue;
      }
      const candidate = group.candidates.get(candidateId);
      if (candidate) return candidate;
    }
    throw new SkillsError('candidate-expired', 'Resolve the Skill again before installing it.');
  }

  function sourceFor(candidate: SkillSourceCandidate): SkillSourceAdapter {
    const source = deps.sources[candidate.source.registry];
    if (!source) throw new SkillsError('source-invalid', 'This Skill source is unavailable.');
    return source;
  }

  async function toPublicCandidate(candidate: SkillSourceCandidate): Promise<SkillCandidate> {
    const installed = await findInstalled(candidate);
    return {
      candidateId: candidate.candidateId,
      name: candidate.name,
      description: candidate.description,
      source: candidate.source,
      author: candidate.author,
      version: candidate.version,
      tags: candidate.tags,
      installedSkillId: installed?.id ?? null,
    };
  }

  /** The installation in this candidate's folder, when it came from the same origin. */
  async function findInstalled(candidate: SkillSourceCandidate) {
    const installed = await deps.skills.findByFolderName(candidate.name);
    return installed && installedSkillLocator(installed) === candidate.source.locator
      ? installed
      : null;
  }

  /** Validate package bytes and report the app's limitations separately. */
  async function acquireAndInspect(
    candidate: SkillSourceCandidate,
    signal?: AbortSignal,
  ): Promise<{
    inspection: SkillInspection;
    package: ValidatedSkillPackage | null;
    files: SkillPackageFiles | null;
  }> {
    const acquisition = await sourceFor(candidate).acquire(candidate, signal);
    const validation = acquisition.ok
      ? await validateSkillPackage(acquisition.files, { expectedName: acquisition.expectedName })
      : acquisition;
    signal?.throwIfAborted();
    const publicCandidate = await toPublicCandidate(candidate);
    if (!validation.ok) {
      return {
        inspection: {
          candidate: publicCandidate,
          package: null,
          issues: validation.issues,
          limitations: null,
        },
        package: null,
        files: null,
      };
    }
    const pkg = validation.package;
    return {
      inspection: {
        candidate: publicCandidate,
        package: {
          name: pkg.name,
          description: pkg.description,
          author: pkg.author,
          version: pkg.version,
          license: pkg.license,
          compatibility: pkg.compatibility,
          tags: pkg.tags,
          invocation: pkg.invocation,
          manifest: pkg.manifest,
          contentHash: pkg.contentHash,
          instructions: pkg.instructions,
        },
        issues: [],
        limitations: evaluateSkillLimitations({
          manifest: pkg.manifest,
          profile: deriveSkillProfile(pkg),
        }),
      },
      package: pkg,
      files: acquisition.ok ? acquisition.files : null,
    };
  }

  function toRecord(
    pkg: ValidatedSkillPackage,
    candidate?: SkillSourceCandidate,
  ): SkillInstallRecord {
    return {
      name: pkg.name,
      description: pkg.description,
      source: 'marketplace',
      sourceUrl: candidate?.source.url ?? null,
      author: pkg.author ?? candidate?.author ?? null,
      version: pkg.version ?? candidate?.version ?? null,
      tags: pkg.tags.length > 0 ? pkg.tags : (candidate?.tags ?? []),
      contentHash: pkg.contentHash,
      manifest: pkg.manifest,
      // Read from the bytes once, here; reads only compare stored facts with the app's capabilities.
      profile: deriveSkillProfile(pkg),
      invocation: pkg.invocation,
    };
  }

  const bundledFiles = {
    [BUILT_IN_OFFICE_SKILL_NAME]: cherryOfficeFiles,
    [BUILT_IN_HTML_SKILL_NAME]: cherryHtmlFiles,
  } satisfies Record<BuiltInSkillName, () => SkillPackageFiles>;

  async function provision(name: BuiltInSkillName) {
    const installed = await deps.skills.findByFolderName(name);
    if (installed && installed.source !== 'builtin') return;
    const files = bundledFiles[name]();
    if (
      installed &&
      deps.storage.hasRevision(installed) &&
      installed.contentHash === (await computeContentHash(files))
    )
      return;
    const validation = await validateSkillPackage(files, {
      expectedName: name,
    });
    if (!validation.ok)
      throw new SkillsError('package-invalid', `Invalid built-in Skill package: ${name}.`);
    const record = toRecord(validation.package);
    const handle = await deps.storage.stage(files);
    try {
      await deps.db.withWriteTx(async (tx) => {
        await deps.storage.publish(handle, {
          folderName: record.name,
          contentHash: record.contentHash,
        });
        await deps.skills.saveBuiltInTx(tx, record);
      });
      changes.fire();
    } catch (error) {
      deps.storage.discardStaging(handle);
      throw error;
    }
  }

  const module: SkillsBackend = {
    async getBuiltInOffer(agentId, name) {
      if (deps.suggestions.read().includes(name)) return null;
      const offer = await deps.skills.findBuiltInOffer(agentId, name);
      if (!offer || !deps.storage.hasRevision(offer)) return null;
      const { id, contentHash, checkLibrary } = offer;
      const isCurrent = async (tx?: Database) => {
        const current = await deps.skills.findBuiltInOffer(agentId, name, tx);
        return (
          current?.id === id &&
          current.contentHash === contentHash &&
          deps.storage.hasRevision(current)
        );
      };
      return {
        id,
        contentHash,
        name,
        checkLibrary,
        async instructionLength() {
          const skill = await deps.skills.getById(id);
          if (
            skill.source !== 'builtin' ||
            skill.folderName !== name ||
            skill.contentHash !== contentHash
          )
            return null;
          const bytes = await deps.storage.readFile(skill, 'SKILL.md');
          const instructions = formatSkillInstructions(bytes, evaluateSkillLimitations(skill));
          return instructions === null ? null : [...instructions].length;
        },
        async claim(signal) {
          signal.throwIfAborted();
          const seen = deps.suggestions.read();
          if (claimingSuggestion || seen.includes(name)) return false;
          claimingSuggestion = true;
          try {
            if (!(await isCurrent())) return false;
            signal.throwIfAborted();
            await deps.suggestions.write([...seen, name]);
            return true;
          } finally {
            claimingSuggestion = false;
          }
        },
        async enable(signal) {
          signal.throwIfAborted();
          const enabled = await deps.db.withWriteTx(async (tx) => {
            if (!(await isCurrent(tx))) return false;
            signal.throwIfAborted();
            await deps.skills.applyBindingUpdatesTx(tx, agentId, [
              { skillId: id, isEnabled: true },
            ]);
            signal.throwIfAborted();
            return true;
          });
          if (enabled) changes.fire();
          return enabled;
        },
      };
    },
    availability: {
      read: (skill) => ({
        isPackageMissing: !deps.storage.hasRevision(skill),
        limitations: evaluateSkillLimitations(skill),
      }),
    },
    instructionReader: {
      async read(skill) {
        if (!skill.manifest.some(({ path }) => path === 'SKILL.md')) return null;
        const bytes = await deps.storage.readFile(skill, 'SKILL.md');
        const text = bytes ? decodeUtf8(bytes) : null;
        const parsed = text === null ? null : parseSkillEntry(text);
        return parsed && 'body' in parsed ? parsed.body.trim() : null;
      },
    },

    async search(query, signal) {
      const trimmed = query.trim();
      if (!trimmed || trimmed.length > 200)
        throw new SkillsError('source-invalid', 'Provide concise Skill search keywords.');
      return deps.marketplace.search(trimmed, signal);
    },

    popular: (signal) => deps.marketplace.popular(signal),
    searchSkillsSh: (query, signal) => deps.marketplace.searchSkillsSh(query, signal),
    listCherryin: (input, signal) => deps.marketplace.listCherryin(input, signal),
    async getCherryin(id, signal) {
      const [detail, installed] = await Promise.all([
        deps.marketplace.getCherryin(id, signal),
        deps.skills.listBySourcePrefix(`${cherryinSkillUrl(id)}#`),
      ]);
      return {
        ...detail,
        installed: installed.flatMap((skill) => {
          const location = skill.sourceUrl ? parseCherryinSkillUrl(skill.sourceUrl) : null;
          return location?.entryPath
            ? [{ skillId: skill.id, name: skill.name, entryPath: location.entryPath }]
            : [];
        }),
      };
    },

    async resolve(url, signal) {
      const resolved = await deps.marketplace.resolveUrl(url, signal);
      const publicCandidates = await Promise.all(resolved.map(toPublicCandidate));
      signal?.throwIfAborted();
      remember(resolved);
      return publicCandidates;
    },

    async inspect(candidateId, signal) {
      const { inspection } = await acquireAndInspect(requireCandidate(candidateId), signal);
      return inspection;
    },

    async install(input: InstallSkillInput, signal) {
      const candidate = requireCandidate(input.candidateId);
      const occupant = await deps.skills.findByFolderName(candidate.name);
      const existing =
        occupant && installedSkillLocator(occupant) === candidate.source.locator ? occupant : null;
      if (occupant && !existing)
        throw new SkillsError(
          'name-conflict',
          `A different Skill named ${candidate.name} is already installed.`,
        );
      if (existing && !input.agentIds?.length)
        throw new SkillsError('already-installed', 'This Skill is already installed.');
      const { inspection, package: pkg, files } = await acquireAndInspect(candidate, signal);
      if (!pkg || !files) {
        throw new SkillsError('package-invalid', 'The Skill package failed validation.', {
          issues: inspection.issues,
        });
      }
      for (const agentId of input.agentIds ?? []) {
        if (!(await deps.agentExists(agentId)))
          throw new SkillsError('not-found', 'The target Agent no longer exists.');
      }
      signal?.throwIfAborted();

      if (existing) {
        if (!deps.storage.hasRevision(existing))
          throw new SkillsError(
            'already-installed',
            'An existing revision needs an explicit update or repair.',
          );
        await deps.db.withWriteTx(async (tx) => {
          for (const agentId of input.agentIds ?? [])
            await deps.skills.applyBindingUpdatesTx(tx, agentId, [
              { skillId: existing.id, isEnabled: true },
            ]);
        });
        changes.fire();
        return existing;
      }
      const handle = await deps.storage.stage(files);
      try {
        const skill = await deps.db.withWriteTx(async (tx) => {
          signal?.throwIfAborted();
          // Publish before the row commits: a failed commit leaves an orphan
          // directory that reconciliation reclaims, never a row without bytes.
          await deps.storage.publish(handle, {
            folderName: pkg.name,
            contentHash: pkg.contentHash,
          });
          return deps.skills.createTx(tx, toRecord(pkg, candidate), input.agentIds ?? []);
        });
        const key = candidate.archiveMember?.key ?? candidate.candidateId;
        const group = candidateGroups.get(key);
        if (group?.candidates.get(candidate.candidateId) === candidate) {
          group.candidates.delete(candidate.candidateId);
          if (group.candidates.size === 0) candidateGroups.delete(key);
        }
        changes.fire();
        return skill;
      } catch (error) {
        deps.storage.discardStaging(handle);
        // Startup reconciliation removes a revision no committed row references.
        if (isDataApiError(error) && error.code === ErrorCode.CONFLICT) {
          if (await findInstalled(candidate))
            throw new SkillsError('already-installed', 'This Skill is already installed.', {
              cause: error,
            });
          throw new SkillsError('name-conflict', 'A Skill with this name already exists.', {
            cause: error,
          });
        }
        throw error;
      }
    },

    async update(skillId, signal): Promise<SkillUpdateResult> {
      const current = await deps.skills.getById(skillId);
      const locator = installedSkillLocator(current);
      if (!locator) throw new SkillsError('source-invalid', 'This Skill source is unavailable.');
      const candidate =
        locator.startsWith('cherryin:') && deps.sources.cherryin
          ? await deps.sources.cherryin.resolve(locator, signal)
          : await deps.sources.github.resolveUrl(current.sourceUrl!, signal);
      const { inspection, package: pkg, files } = await acquireAndInspect(candidate, signal);
      if (!pkg || !files) {
        remember([candidate]);
        return { outcome: 'rejected', skill: current, inspection };
      }
      if (pkg.name !== current.folderName) {
        remember([candidate]);
        return {
          outcome: 'rejected',
          skill: current,
          inspection: {
            ...inspection,
            package: null,
            issues: [{ code: 'name-mismatch', subject: current.folderName }],
          },
        };
      }
      if (pkg.contentHash === current.contentHash && deps.storage.hasRevision(current)) {
        return { outcome: 'unchanged', skill: current };
      }
      const handle = await deps.storage.stage(files);
      try {
        const skill = await deps.db.withWriteTx(async (tx) => {
          signal?.throwIfAborted();
          await deps.storage.publish(handle, {
            folderName: current.folderName,
            contentHash: pkg.contentHash,
          });
          return deps.skills.updateRevisionTx(tx, skillId, toRecord(pkg, candidate));
        });
        changes.fire();
        // The previous revision stays until reconciliation so an active turn can finish reading it.
        return { outcome: 'updated', skill };
      } catch (error) {
        deps.storage.discardStaging(handle);
        throw error;
      }
    },

    async create(input, signal) {
      const { package: pkg, files } = await authorSkillPackage(input, await deps.readAuthor());
      if (await deps.skills.findByFolderName(pkg.name))
        throw new SkillsError('already-installed', 'A Skill with this name already exists.');
      signal?.throwIfAborted();
      const handle = await deps.storage.stage(files);
      try {
        const skill = await deps.db.withWriteTx(async (tx) => {
          signal?.throwIfAborted();
          await deps.storage.publish(handle, {
            folderName: pkg.name,
            contentHash: pkg.contentHash,
          });
          return deps.skills.createTx(tx, toRecord(pkg), []);
        });
        changes.fire();
        return skill;
      } catch (error) {
        deps.storage.discardStaging(handle);
        if (isDataApiError(error) && error.code === ErrorCode.CONFLICT)
          throw new SkillsError('already-installed', 'A Skill with this name already exists.', {
            cause: error,
          });
        throw error;
      }
    },

    async previewAdaptation(input, signal) {
      const prepared = await prepareAdaptation(input, signal);
      return {
        skill: prepared.skill,
        instructions: prepared.package.instructions,
        previousInstructions: prepared.previousInstructions,
      };
    },

    async adapt(input, signal) {
      const prepared = await prepareAdaptation(input, signal);
      const handle = await deps.storage.stage(prepared.files);
      try {
        const skill = await deps.db.withWriteTx(async (tx) => {
          signal?.throwIfAborted();
          await deps.storage.publish(handle, {
            folderName: prepared.skill.folderName,
            contentHash: prepared.package.contentHash,
          });
          return deps.skills.updateRevisionTx(
            tx,
            input.skillId,
            {
              ...prepared.skill,
              contentHash: prepared.package.contentHash,
              manifest: prepared.package.manifest,
            },
            input.expectedContentHash,
          );
        });
        changes.fire();
        return skill;
      } catch (error) {
        deps.storage.discardStaging(handle);
        throw error;
      }
    },

    async uninstall(skillId) {
      await deps.skills.getById(skillId);
      await deps.db.withWriteTx((tx) => deps.skills.deleteTx(tx, skillId));
      changes.fire();
      // Existing turns keep their pinned files until startup reconciliation.
      // The deleted row and bindings already exclude every new turn.
    },

    subscribeChanges(listener) {
      const subscription = changes.event(listener);
      return () => subscription.dispose();
    },

    async reconcileStorage() {
      const live = await deps.skills.listStorageReferences();
      deps.storage.reconcile(live);
      for (const name of BUILT_IN_SKILL_NAMES) await provision(name);
    },
  };
  return module;
}

export type { Skill };
