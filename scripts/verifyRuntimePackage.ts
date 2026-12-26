import { execFileSync } from 'node:child_process';
import { basename, extname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { bundleName, readWorkspaceBase } from '../plugins/withWorkspaceRunner/base';

/** Check the packaged resources, after EAS has generated a new native tree in its own workdir. */
export function verifyRuntimePackage(path: string, env: NodeJS.ProcessEnv) {
  if (!env.CHERRY_RUNTIME_CHANNEL) throw new Error('Missing expected workspace channel');
  const expected = JSON.parse(env.CHERRY_RUNTIME_CHANNEL);
  function read(entry: string, maxBuffer = 1024 * 1024) {
    return execFileSync('/usr/bin/unzip', ['-p', path, entry], { maxBuffer });
  }
  const entries = execFileSync('/usr/bin/unzip', ['-Z1', path], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  }).split(/\r?\n/);
  const extension = extname(path);
  let root: string;
  let actual: unknown;
  if (extension === '.apk' || extension === '.aab') {
    const module = extension === '.aab' ? 'base/' : '';
    const engines = entries.filter((name) =>
      /(^|\/)lib\/arm64-v8a\/libjavet-v8-android[^/]*\.so$/.test(name),
    );
    if (
      engines.length !== 1 ||
      !engines[0]!.startsWith(module + 'lib/arm64-v8a/') ||
      entries.some((name) => name.startsWith('workspaceengine/'))
    )
      throw new Error('Expected one arm64 V8 library in the Android base module');
    root = module + 'assets/';
    actual = JSON.parse(read(root + 'workspace-runner.json').toString());
  } else if (extension === '.ipa') {
    const roots = entries.filter((entry) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(entry));
    if (roots.length !== 1) throw new Error('Expected one workspace app in the IPA');
    const plist = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], {
      input: read(roots[0]!),
      encoding: 'utf8',
    });
    actual = JSON.parse(JSON.parse(plist).CherryWorkspaceRunner);
    root = roots[0]!.slice(0, -'Info.plist'.length);
  } else {
    throw new Error('Expected a workspace APK, AAB or IPA');
  }

  const { version, files } = readWorkspaceBase(expected, env.CHERRY_RUNTIME_ASSETS);
  const bundle = { version, digests: [...files.keys()] };
  if (!isDeepStrictEqual(actual, { ...expected, bundle }))
    throw new Error('Workspace channel mismatch');
  const prefix = root + bundleName + '/';
  const resources = entries.filter((name) => name.startsWith(prefix) && name !== prefix);
  if (resources.length !== files.size) throw new Error('Unexpected workspace resource count');
  for (const [digest, bytes] of files) {
    if (!read(prefix + digest, bytes.length).equals(bytes))
      throw new Error('Workspace resource mismatch for ' + digest);
  }
}

if (basename(process.argv[1] ?? '') === 'verifyRuntimePackage.ts') {
  verifyRuntimePackage(process.argv[2] ?? '', process.env);
  console.log('Verified packaged workspace runtime');
}
