import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function createFixtureRepo(root: string, buildCounterFile: string) {
  writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');

  const viteDir = join(root, 'node_modules/vite/bin');
  mkdirSync(viteDir, { recursive: true });
  writeFileSync(
    join(root, 'node_modules/vite/package.json'),
    JSON.stringify({ name: 'vite', version: '7.3.8', bin: { vite: 'bin/vite.js' } }),
  );
  writeFileSync(
    join(viteDir, 'vite.js'),
    `const fs = require('node:fs');
const path = require('node:path');
const cwd = process.cwd();
const name = path.basename(cwd);
fs.appendFileSync(process.env.VITE_COUNTER_FILE, name + '\\n');
const dist = path.join(cwd, 'dist');
fs.mkdirSync(dist, { recursive: true });
const tag = fs.readFileSync(path.join(cwd, 'src/main.ts'), 'utf8');
if (name === 'file-preview-webview') {
  fs.writeFileSync(path.join(dist, 'file-preview.html'), '<html>' + tag + '</html>');
  fs.writeFileSync(path.join(dist, 'pdf-resources.bin'), Buffer.from('pdf-' + tag));
  fs.writeFileSync(path.join(dist, 'pdf-resources.json'), JSON.stringify({ tag }));
} else {
  fs.writeFileSync(path.join(dist, 'mermaid.html'), '<html>' + tag + '</html>');
}
`,
  );

  for (const pkgName of ['file-preview-webview', 'mermaid-webview'] as const) {
    const pkgDir = join(root, 'packages', pkgName);
    mkdirSync(join(pkgDir, 'src'), { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name: `@cherrystudio/${pkgName}`, version: '0.0.0' }),
    );
    writeFileSync(join(pkgDir, 'index.html'), '<html></html>');
    writeFileSync(join(pkgDir, 'vite.config.ts'), 'export default {};');
    writeFileSync(join(pkgDir, 'tsconfig.json'), '{}');
    writeFileSync(join(pkgDir, 'src/main.ts'), 'v1');
  }

  // Symlink or provide node_modules inside packages so createRequire resolves vite
  const fpDepDir = join(root, 'node_modules/@cherrystudio/file-preview/dist');
  mkdirSync(fpDepDir, { recursive: true });
  writeFileSync(
    join(root, 'node_modules/@cherrystudio/file-preview/package.json'),
    JSON.stringify({ name: '@cherrystudio/file-preview', version: '0.5.8' }),
  );
  writeFileSync(join(fpDepDir, 'react.js'), 'export const Preview = () => null;');

  const mermaidDepDir = join(root, 'node_modules/mermaid');
  mkdirSync(mermaidDepDir, { recursive: true });
  writeFileSync(
    join(mermaidDepDir, 'package.json'),
    JSON.stringify({ name: 'mermaid', version: '12.2.0' }),
  );

  void buildCounterFile;
}

function runEnsure(
  repoRoot: string,
  pkgName: 'file-preview-webview' | 'mermaid-webview',
  env: NodeJS.ProcessEnv,
) {
  const scriptUrl = pathToFileURL(resolve('scripts/webviewBuildCache.mjs')).href;
  const code = `
import { ensureWebviewBuild } from ${JSON.stringify(scriptUrl)};
const res = ensureWebviewBuild({
  pkgName: ${JSON.stringify(pkgName)},
  pkgDir: ${JSON.stringify(join(repoRoot, 'packages', pkgName))},
  repoRoot: ${JSON.stringify(repoRoot)},
});
process.stdout.write(JSON.stringify(res));
`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
    timeout: 15_000,
  });
  expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
  return JSON.parse(result.stdout) as { cacheHit: boolean; bypassed: boolean; cacheDir: string };
}

describe('webviewBuildCache', () => {
  let root: string;
  let cacheHome: string;
  let counterFile: string;
  let env: NodeJS.ProcessEnv;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cherry-webview-cache-'));
    cacheHome = join(root, 'xdg-cache');
    counterFile = join(root, 'vite-runs.log');
    createFixtureRepo(root, counterFile);
    env = {
      ...process.env,
      XDG_CACHE_HOME: cacheHome,
      VITE_COUNTER_FILE: counterFile,
    };
    delete env.CHERRY_DISABLE_WEBVIEW_CACHE;
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('caches file-preview-webview outputs atomically, hits without invoking Vite, and invalidates on source edits', () => {
    const first = runEnsure(root, 'file-preview-webview', env);
    expect(first.cacheHit).toBe(false);
    expect(readFileSync(counterFile, 'utf8')).toBe('file-preview-webview\n');
    const distDir = join(root, 'packages/file-preview-webview/dist');
    expect(readFileSync(join(distDir, 'file-preview.html'), 'utf8')).toBe('<html>v1</html>');
    expect(readFileSync(join(distDir, 'pdf-resources.bin'), 'utf8')).toBe('pdf-v1');
    expect(JSON.parse(readFileSync(join(distDir, 'pdf-resources.json'), 'utf8'))).toEqual({
      tag: 'v1',
    });

    // Simulate clean EAS workdir without dist/
    rmSync(distDir, { recursive: true, force: true });
    const second = runEnsure(root, 'file-preview-webview', env);
    expect(second.cacheHit).toBe(true);
    expect(second.cacheDir).toBe(first.cacheDir);
    expect(readFileSync(counterFile, 'utf8')).toBe('file-preview-webview\n');
    expect(readFileSync(join(distDir, 'file-preview.html'), 'utf8')).toBe('<html>v1</html>');
    expect(readFileSync(join(distDir, 'pdf-resources.bin'), 'utf8')).toBe('pdf-v1');
    expect(JSON.parse(readFileSync(join(distDir, 'pdf-resources.json'), 'utf8'))).toEqual({
      tag: 'v1',
    });

    // Source change invalidates key and rebuilds
    writeFileSync(join(root, 'packages/file-preview-webview/src/main.ts'), 'v2');
    const third = runEnsure(root, 'file-preview-webview', env);
    expect(third.cacheHit).toBe(false);
    expect(third.cacheDir).not.toBe(first.cacheDir);
    expect(readFileSync(counterFile, 'utf8')).toBe('file-preview-webview\nfile-preview-webview\n');
    expect(readFileSync(join(distDir, 'file-preview.html'), 'utf8')).toBe('<html>v2</html>');
  });

  it('recovers cleanly when a cached webview artifact is corrupted or incomplete', () => {
    const first = runEnsure(root, 'mermaid-webview', env);
    expect(first.cacheHit).toBe(false);
    writeFileSync(join(first.cacheDir, 'mermaid.html'), 'corrupted');
    rmSync(join(root, 'packages/mermaid-webview/dist'), { recursive: true, force: true });

    const recovered = runEnsure(root, 'mermaid-webview', env);
    expect(recovered.cacheHit).toBe(false);
    expect(readFileSync(join(root, 'packages/mermaid-webview/dist/mermaid.html'), 'utf8')).toBe(
      '<html>v1</html>',
    );
    expect(readFileSync(counterFile, 'utf8')).toBe('mermaid-webview\nmermaid-webview\n');
    expect(
      readdirSync(join(cacheHome, 'cherry-studio-app/webview-dist')).some((e) =>
        e.endsWith('.lock'),
      ),
    ).toBe(false);
    expect(existsSync(join(recovered.cacheDir, '.complete'))).toBe(true);
  });

  it('includes NODE_ENV, resolves unexported @cherrystudio/file-preview assets, and reclaims dead-PID locks', () => {
    const fpRoot = join(root, 'node_modules/@cherrystudio/file-preview');
    mkdirSync(join(fpRoot, 'dist/assets'), { recursive: true });
    writeFileSync(
      join(fpRoot, 'package.json'),
      JSON.stringify({
        name: '@cherrystudio/file-preview',
        version: '0.5.8',
        exports: { './assets/*': './dist/assets/*' },
      }),
    );
    writeFileSync(join(fpRoot, 'dist/assets/pdf.worker.js'), 'worker-v1');

    const prod = runEnsure(root, 'file-preview-webview', { ...env, NODE_ENV: 'production' });
    const dev = runEnsure(root, 'file-preview-webview', { ...env, NODE_ENV: 'development' });
    expect(dev.cacheHit).toBe(false);
    expect(dev.cacheDir).not.toBe(prod.cacheDir);

    // Mutate dist file inside @cherrystudio/file-preview (same lockfile & version)
    writeFileSync(join(fpRoot, 'dist/react.js'), 'export const Preview = () => "v2";');
    rmSync(join(root, 'packages/file-preview-webview/dist'), { recursive: true, force: true });
    const updatedDep = runEnsure(root, 'file-preview-webview', { ...env, NODE_ENV: 'production' });
    expect(updatedDep.cacheHit).toBe(false);
    expect(updatedDep.cacheDir).not.toBe(prod.cacheDir);

    // Reclaim stale dead-PID lock without waiting for mtime timeout
    writeFileSync(join(fpRoot, 'dist/react.js'), 'export const Preview = () => "v3";');
    rmSync(join(root, 'packages/file-preview-webview/dist'), { recursive: true, force: true });
    const probeEnv: NodeJS.ProcessEnv = { ...env, NODE_ENV: 'production' };
    const nextCache = runEnsure(root, 'file-preview-webview', probeEnv);
    rmSync(nextCache.cacheDir, { recursive: true, force: true });
    const lockDir = `${nextCache.cacheDir}.lock`;
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(lockDir, 'owner'), '999999-deadtoken\n');

    const reclaimed = runEnsure(root, 'file-preview-webview', probeEnv);
    expect(reclaimed.cacheHit).toBe(false);
    expect(existsSync(lockDir)).toBe(false);
  });
});
