import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { type Expression, parseSync } from 'oxc-parser';

const directory = 'migrations/sqlite-drizzle';
const bundlePath = 'src/backend/data/db/migrations.ts';

// Backup manifests compare each timestamp and exact SQL digest. Append pins at release.
const released = [
  [
    '0000_initial',
    1789461429602,
    '9a03141be209a48c822037afac31c2ee3574043e30a6bacff40d8137400f268b',
  ],
  [
    '0001_hot_cammi',
    1790057476804,
    '8780c006dc63c0b41d92fdca5d15782abecd4e593c207bc260bfb90304abc2e1',
  ],
  [
    '0002_orange_thunderbolt_ross',
    1790763054621,
    'd88c049ae2cbe4f4688771ad760e6766993aa38d702a97dc7d381902f5969f1a',
  ],
  [
    '0003_align_agent_fields',
    1791466514296,
    '3f7b128e34183342189bde368ebf06397192ea0d8b04be922f1d840cd65ae9bb',
  ],
  [
    '0004_agent_message_replay',
    1791522027135,
    '194609431a9bf65f90b6113435dfd7da9ab1ae6d9ab02e6c3409d9fb5456aff6',
  ],
  [
    '0005_drop_agent_message_replay',
    1791604278384,
    'c98925f35d5ff7182910c764958e28a75e82692f9c9ced2b1af49ff1ef4bf494',
  ],
  [
    '0006_agent_skills',
    1791612026855,
    'ea67ff6df97ab8cf004a46ffa6c246d41fe9c9263fe941776a74aca306084ae0',
  ],
  [
    '0007_agent_mode',
    1791630575230,
    '8c65114cf26b5b75d6722ca19828c6a2c85c4859b95000c705bfc86842172b23',
  ],
  [
    '0008_mcp_remote_oauth',
    1791796001226,
    '6ae5b020270f58f40a743337753df327412cb7ae801dfcfb7a83b5ffce05c4a6',
  ],
  [
    '0009_painting_boards',
    1792064823964,
    '382a07c250ec6a4e1ca83186574f9b7f0de3145b0382751787b27e89509b3a9e',
  ],
  [
    '0010_fearless_jubilee',
    1792071479861,
    '0d911c07cdd0b67873dc461931af613e1be8420580210ae038de63f6516aebde',
  ],
  [
    '0011_file_library',
    1792074154479,
    'bacba6dc7b4ce0878615e380d3944259d7fa48a84413c1d0c174f0aab391ffa2',
  ],
  [
    '0012_message_tree',
    1792209852632,
    '519444757883d69da3d44567d061ccca37aadec511c23511e714bd9701905339',
  ],
  [
    '0013_agent_session_branches',
    1793861467616,
    '8071152c10de40fa0baee02368f33e18f113ec183e4ed84aa1b8dd328da308b6',
  ],
  [
    '0014_desktop_connection_alias',
    1793945101208,
    '0a0616d23d122aef23277c72fccb10b2d5cd1efe5139f088a5d377672ea7236b',
  ],
  [
    '0015_managed_remote_id',
    1794193403769,
    'df74c3f3627533c754508fc9b1677339c30bc4bcfe2f37172d5611b8a69f41a6',
  ],
  [
    '0016_agent_session_model',
    1794986416033,
    'fbb4bade7d5f404bcaf18188dda90684409fbb88032cafcb4d650b99f2ea145a',
  ],
  [
    '0017_agent_message_resource_index',
    1796094472755,
    'a918e0471c52f133a67c9872d128d2f39b83ca174feb38f9a9f3afd1a3ab85e3',
  ],
  [
    '0018_agent_session_message_parts',
    1796283654311,
    '0083eeb07158b4aed9ede6d0b5dd18f9a71fe5f85e15383bbdbd6d4800cc44e2',
  ],
  [
    '0019_agent_session_timeline_pos',
    1796285265242,
    '6b76db6eab1c717a42bb1bfa5ac395b96d2fcbff732e420a8de3f901487fabbe',
  ],
  [
    '0020_agent_session_family_and_file_indexes',
    1796289613061,
    'b8918714cd649483f6b9701d5612ee82fc0bac8ba3a2f3cd9f4798a9b1be40c9',
  ],
  [
    '0021_desktop_connection_relay',
    1796373816204,
    '0e0eb8b23d028a259a82f21ffa9f26207a8026d9f81c48c21ed23ed2aa6c128d',
  ],
  [
    '0022_creations',
    1796616264816,
    '23f2d178b4e5658ba721a1f38781d37b6a2aae4d85d62cb8e8d59a6e88b6078b',
  ],
  [
    '0023_agent_default_ssh_profile',
    1796749380161,
    '77c7af6666e85471e32158e115d5946c01998613d15cf5e3566ff10ad24f4b5a',
  ],
  [
    '0024_user_model_capabilities_explicit',
    1796791286494,
    'b8c0646bcb82e885adaab7ed39b94aff4397601a16661710b6d468408df6fdbd',
  ],
  [
    '0025_agent_default_workspace_folder',
    1796806961086,
    'de234633fff201f9ee57e51d91bbd4f03576df865cc8a8fb8ecc84b97c2a9785',
  ],
  [
    '0026_session_delegations',
    1797240744639,
    'c02fac416fed2f4328364ec0834b73d4688c16c3d2bd6282f913add63b56c555',
  ],
  [
    '0027_agent_session_trash',
    1797314580702,
    '894a72c14f6783272128d392e15bcb2b5dec49493b006a8f67a6e3653141daaf',
  ],
  [
    '0028_mini_apps',
    1797940148421,
    '43ce113a1b941e7eec336eaf9855ab98a97c37734f5bee0df95dff44d613a1fe',
  ],
  [
    '0029_agent_session_auto_model_choice',
    1798003751408,
    '4d09623fa4f584234c42d4d2e1df0688e0bd54a7691eca7b35270169b103fc90',
  ],
] as const;

type Entry = { idx: number; tag: string; when: number };

function properties(object: Expression | null | undefined) {
  assert(object?.type === 'ObjectExpression', `Expected a static object in ${bundlePath}`);
  const fields = new Map<string, Expression>();
  for (const property of object.properties) {
    assert(
      property.type === 'Property' && !property.computed && property.key.type === 'Identifier',
      `Expected a static migration key in ${bundlePath}`,
    );
    const name = property.key.name;
    assert(!fields.has(name), `Duplicate ${name} in ${bundlePath}`);
    fields.set(name, property.value);
  }
  return fields;
}

function checkBundle(entries: Entry[]) {
  const { program, errors } = parseSync(bundlePath, readFileSync(bundlePath, 'utf8'));
  assert.deepEqual(errors, []);
  const imports = new Map<string, string>();
  let bundle: Expression | null | undefined;
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      const [binding] = statement.specifiers;
      assert(
        binding?.type === 'ImportDefaultSpecifier',
        `Expected a default import for ${statement.source.value}`,
      );
      imports.set(binding.local.name, resolve(dirname(bundlePath), statement.source.value));
    }
    if (
      statement.type === 'ExportNamedDeclaration' &&
      statement.declaration?.type === 'VariableDeclaration'
    ) {
      for (const { id, init } of statement.declaration.declarations) {
        if (id.type === 'Identifier' && id.name === 'migrations') bundle = init;
      }
    }
  }
  assert.equal(
    imports.size,
    entries.length + 1,
    `Expected only the journal and registered SQL in ${bundlePath}`,
  );
  const exported = properties(bundle);
  const journal = exported.get('journal');
  assert(journal?.type === 'Identifier', 'Missing bundled journal');
  assert.equal(imports.get(journal.name), resolve(directory, 'meta/_journal.json'));
  const sql = properties(exported.get('migrations'));
  for (const { idx, tag } of entries) {
    const key = `m${String(idx).padStart(4, '0')}`;
    const binding = sql.get(key);
    assert(binding?.type === 'Identifier', `Missing ${key} for ${tag} in ${bundlePath}`);
    assert.equal(
      imports.get(binding.name),
      resolve(directory, `${tag}.sql`),
      `Wrong SQL for ${key} in ${bundlePath}`,
    );
  }
  assert.equal(sql.size, entries.length, `Unexpected migration in ${bundlePath}`);
}

const { entries }: { entries: Entry[] } = JSON.parse(
  readFileSync(join(directory, 'meta/_journal.json'), 'utf8'),
);
assert(Array.isArray(entries) && entries.length >= released.length, 'Missing released migrations');
assert.deepEqual(
  readdirSync(directory)
    .filter((file) => file.endsWith('.sql'))
    .sort(),
  entries.map(({ tag }) => `${tag}.sql`),
);
for (const [index, { idx, when, tag }] of entries.entries()) {
  assert(
    idx === index && tag.startsWith(`${String(index).padStart(4, '0')}_`),
    `Invalid migration index for ${tag}`,
  );
  assert(
    Number.isSafeInteger(when) && when > (entries[index - 1]?.when ?? 0),
    `Invalid migration timestamp for ${tag}`,
  );
  const pin = released[index];
  if (!pin) continue;
  const digest = createHash('sha256')
    .update(readFileSync(join(directory, `${tag}.sql`)))
    .digest('hex');
  assert.deepEqual(
    [tag, when, digest],
    pin,
    `Released migration ${pin[0]} changed. Restore it and append a migration.`,
  );
}
checkBundle(entries);
console.log(
  `Verified ${entries.length} bundled migrations and ${released.length} released backup signatures.`,
);
