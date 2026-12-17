# Cherry Mobile Mini Apps (`@cherrystudio/mini-apps`)

Pure TypeScript package (zero React, React Native, Expo, or Node-only runtime imports) owning the portable Mini Apps domain for Cherry Studio Mobile:

- **Manifest & `.cherryapp` Codec** (`src/codec.ts`): portable v1 archive format with integrity checksum, prototype-key rejection, and bounded payload validation.
- **Isolated Storage Protocol & Undo Log** (`src/storageProtocol.ts`): per-`appId` KV and lightweight JSON document tables with structured query filtering and deterministic inverse-based undo.
- **Version Snapshot Retention** (`src/versioning.ts`): bounded 10-version HTML snapshot retention and rollback planning that preserves all user data.
- **Sandboxed `window.cherryApp` WebView Bridge** (`src/bridge.ts`): offline Content-Security-Policy, runtime network lockdown, live Cherry theme token sync, and nonce-authenticated RPC framing.

See [Mini Apps Reference](../../docs/references/mini-apps.md) for architecture, persistence, security boundaries, and app integration.
