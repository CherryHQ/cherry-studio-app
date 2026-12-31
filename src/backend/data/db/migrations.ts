import m0000 from '../../../../migrations/sqlite-drizzle/0000_initial.sql';
import m0001 from '../../../../migrations/sqlite-drizzle/0001_hot_cammi.sql';
import m0002 from '../../../../migrations/sqlite-drizzle/0002_orange_thunderbolt_ross.sql';
import m0003 from '../../../../migrations/sqlite-drizzle/0003_align_agent_fields.sql';
import m0004 from '../../../../migrations/sqlite-drizzle/0004_agent_message_replay.sql';
import m0005 from '../../../../migrations/sqlite-drizzle/0005_drop_agent_message_replay.sql';
import m0006 from '../../../../migrations/sqlite-drizzle/0006_agent_skills.sql';
import m0007 from '../../../../migrations/sqlite-drizzle/0007_agent_mode.sql';
import m0008 from '../../../../migrations/sqlite-drizzle/0008_mcp_remote_oauth.sql';
import m0009 from '../../../../migrations/sqlite-drizzle/0009_painting_boards.sql';
import m0010 from '../../../../migrations/sqlite-drizzle/0010_fearless_jubilee.sql';
import m0011 from '../../../../migrations/sqlite-drizzle/0011_file_library.sql';
import m0012 from '../../../../migrations/sqlite-drizzle/0012_message_tree.sql';
import m0013 from '../../../../migrations/sqlite-drizzle/0013_agent_session_branches.sql';
import m0014 from '../../../../migrations/sqlite-drizzle/0014_desktop_connection_alias.sql';
import m0015 from '../../../../migrations/sqlite-drizzle/0015_managed_remote_id.sql';
import m0016 from '../../../../migrations/sqlite-drizzle/0016_agent_session_model.sql';
import m0017 from '../../../../migrations/sqlite-drizzle/0017_agent_message_resource_index.sql';
import m0018 from '../../../../migrations/sqlite-drizzle/0018_agent_session_message_parts.sql';
import m0019 from '../../../../migrations/sqlite-drizzle/0019_agent_session_timeline_pos.sql';
import m0020 from '../../../../migrations/sqlite-drizzle/0020_agent_session_family_and_file_indexes.sql';
import m0021 from '../../../../migrations/sqlite-drizzle/0021_desktop_connection_relay.sql';
import m0022 from '../../../../migrations/sqlite-drizzle/0022_creations.sql';
import m0023 from '../../../../migrations/sqlite-drizzle/0023_agent_default_ssh_profile.sql';
import m0024 from '../../../../migrations/sqlite-drizzle/0024_user_model_capabilities_explicit.sql';
import m0025 from '../../../../migrations/sqlite-drizzle/0025_agent_default_workspace_folder.sql';
import m0026 from '../../../../migrations/sqlite-drizzle/0026_session_delegations.sql';
import m0027 from '../../../../migrations/sqlite-drizzle/0027_agent_session_trash.sql';
import m0028 from '../../../../migrations/sqlite-drizzle/0028_mini_apps.sql';
import m0029 from '../../../../migrations/sqlite-drizzle/0029_agent_session_auto_model_choice.sql';
import m0030 from '../../../../migrations/sqlite-drizzle/0030_creation_receipts.sql';
import journal from '../../../../migrations/sqlite-drizzle/meta/_journal.json';

// Expo SQLite migrations must be bundled into JS; unlike the desktop main
// process, mobile runtime cannot read the Drizzle migration folder directly.
// The initial schema stores only MCP tool bindings.
// Keep this module in the dependency graph when editing imported `.sql` files:
// Metro/Babel inline-import can otherwise serve stale inlined SQL from cache.
export const migrations = {
  journal,
  migrations: {
    m0000,
    m0001,
    m0002,
    m0003,
    m0004,
    m0005,
    m0006,
    m0007,
    m0008,
    m0009,
    m0010,
    m0011,
    m0012,
    m0013,
    m0014,
    m0015,
    m0016,
    m0017,
    m0018,
    m0019,
    m0020,
    m0021,
    m0022,
    m0023,
    m0024,
    m0025,
    m0026,
    m0027,
    m0028,
    m0029,
    m0030,
  },
};
