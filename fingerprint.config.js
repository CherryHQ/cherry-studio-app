/** @type {import('expo/fingerprint').Config} */
module.exports = {
  // EAS assigns native build numbers remotely; they do not change JS/native compatibility.
  sourceSkips: ['PackageJsonAndroidAndIosScriptsIfNotContainRun', 'ExpoConfigVersions'],
  // AnyDoc downloads this version-pinned iOS binary only on macOS. Android autolinking
  // hashes the whole package; keep its version and sources, but exclude the host-only download.
  ignorePaths: [
    '**/node_modules/react-native-anydoc/ios/AnydocCore.xcframework/**/*',
    // pnpm generates executable shims with absolute install paths inside workspace packages.
    '**/node_modules/.bin/**/*',
    // The committed SSH source pin determines compatibility, not its local download cache.
    'modules/ssh/.cache/**/*',
    // NSH's version, checksums and TSX sources are tracked. Extracted SDKs are host-specific.
    'modules/nsh-transcript/.cache/**/*',
    'modules/nsh-transcript/renderer/.nsh/**/*',
  ],
};
