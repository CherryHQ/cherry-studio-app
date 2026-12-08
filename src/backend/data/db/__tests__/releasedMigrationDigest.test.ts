import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const directory = resolve(__dirname, '../../../../../migrations/sqlite-drizzle');

// Backup manifests include the exact SQL digest, so even an equivalent edit to
// a released migration makes existing backups incompatible before row import.
// Pin new migrations here once released; unreleased in-flight migrations are
// intentionally not required to be listed upfront so `--no-tests` PR CI does
// not hide a nightly/release failure during active development.
const releasedDigests = {
  '0000_initial.sql': '9a03141be209a48c822037afac31c2ee3574043e30a6bacff40d8137400f268b',
  '0001_hot_cammi.sql': '8780c006dc63c0b41d92fdca5d15782abecd4e593c207bc260bfb90304abc2e1',
  '0002_orange_thunderbolt_ross.sql':
    'd88c049ae2cbe4f4688771ad760e6766993aa38d702a97dc7d381902f5969f1a',
  '0003_align_agent_fields.sql': '3f7b128e34183342189bde368ebf06397192ea0d8b04be922f1d840cd65ae9bb',
  '0004_agent_message_replay.sql':
    '194609431a9bf65f90b6113435dfd7da9ab1ae6d9ab02e6c3409d9fb5456aff6',
  '0005_drop_agent_message_replay.sql':
    'c98925f35d5ff7182910c764958e28a75e82692f9c9ced2b1af49ff1ef4bf494',
  '0006_agent_skills.sql': 'ea67ff6df97ab8cf004a46ffa6c246d41fe9c9263fe941776a74aca306084ae0',
  '0007_agent_mode.sql': '8c65114cf26b5b75d6722ca19828c6a2c85c4859b95000c705bfc86842172b23',
  '0008_mcp_remote_oauth.sql': '6ae5b020270f58f40a743337753df327412cb7ae801dfcfb7a83b5ffce05c4a6',
  '0009_painting_boards.sql': '382a07c250ec6a4e1ca83186574f9b7f0de3145b0382751787b27e89509b3a9e',
  '0010_fearless_jubilee.sql': '0d911c07cdd0b67873dc461931af613e1be8420580210ae038de63f6516aebde',
  '0011_file_library.sql': 'bacba6dc7b4ce0878615e380d3944259d7fa48a84413c1d0c174f0aab391ffa2',
  '0012_message_tree.sql': '519444757883d69da3d44567d061ccca37aadec511c23511e714bd9701905339',
  '0013_agent_session_branches.sql':
    '8071152c10de40fa0baee02368f33e18f113ec183e4ed84aa1b8dd328da308b6',
  '0014_desktop_connection_alias.sql':
    '0a0616d23d122aef23277c72fccb10b2d5cd1efe5139f088a5d377672ea7236b',
  '0015_managed_remote_id.sql': 'df74c3f3627533c754508fc9b1677339c30bc4bcfe2f37172d5611b8a69f41a6',
  '0016_agent_session_model.sql':
    'fbb4bade7d5f404bcaf18188dda90684409fbb88032cafcb4d650b99f2ea145a',
  '0017_agent_message_resource_index.sql':
    'a918e0471c52f133a67c9872d128d2f39b83ca174feb38f9a9f3afd1a3ab85e3',
  '0018_agent_session_message_parts.sql':
    '0083eeb07158b4aed9ede6d0b5dd18f9a71fe5f85e15383bbdbd6d4800cc44e2',
  '0019_agent_session_timeline_pos.sql':
    '6b76db6eab1c717a42bb1bfa5ac395b96d2fcbff732e420a8de3f901487fabbe',
  '0020_agent_session_family_and_file_indexes.sql':
    'b8918714cd649483f6b9701d5612ee82fc0bac8ba3a2f3cd9f4798a9b1be40c9',
  '0021_desktop_connection_relay.sql':
    '0e0eb8b23d028a259a82f21ffa9f26207a8026d9f81c48c21ed23ed2aa6c128d',
  '0022_creations.sql': '23f2d178b4e5658ba721a1f38781d37b6a2aae4d85d62cb8e8d59a6e88b6078b',
};

test.each(Object.entries(releasedDigests))('preserves the digest of %s', (file, digest) => {
  const sql = readFileSync(join(directory, file));
  expect(createHash('sha256').update(sql).digest('hex')).toBe(digest);
});
