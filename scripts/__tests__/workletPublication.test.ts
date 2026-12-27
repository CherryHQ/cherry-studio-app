import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const { transformSync } = require('@babel/core');
const plugin = require('react-native-worklets/plugin');

it('keeps Jest out of the Metro worklet directory without changing the app transform', () => {
  // Load the project's native ESM Babel plugins in Node, outside Jest's module registry.
  const readOptions = `
    const { loadPartialConfig } = require('@babel/core');
    const { transform } = require('jest-expo/jest-preset');
    const pattern = Object.keys(transform).find(key => new RegExp(key).test('index.ts'));
    const expoJest = transform[pattern][1];
    const metro = { caller: { name: 'metro', bundler: 'metro' } };
    const options = [expoJest, metro, { caller: { name: 'babel-jest' } }, metro].map(input => {
      const config = loadPartialConfig({ ...input, filename: require('node:path').resolve('index.ts') });
      return config.options.plugins.find(p => p.file?.request === 'react-native-worklets/plugin').options;
    });
    process.stdout.write(JSON.stringify(options));
  `;
  const output = execFileSync(process.execPath, ['-e', readOptions], { encoding: 'utf8' });
  expect(JSON.parse(output)).toMatchObject([
    { bundleMode: false },
    { bundleMode: true, importForwarding: { moduleNames: ['remend'] } },
    { bundleMode: false },
    { bundleMode: true, importForwarding: { moduleNames: ['remend'] } },
  ]);
});

function emit(filename: string) {
  transformSync("const step = 1; const set = tag => { 'worklet'; return tag + step; };", {
    filename,
    envName: 'production',
    babelrc: false,
    configFile: false,
    plugins: [[plugin, { bundleMode: true }]],
  });
}

test.each(['succeeds', 'fails'])(
  'a published worklet stays readable when a duplicate write %s',
  async (outcome) => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), 'worklet-publication-'));
    const { resolve } = path;
    const { rm, writeFileSync } = fs;
    try {
      // Isolate the plugin's output from any live Metro workers.
      jest
        .spyOn(path, 'resolve')
        .mockImplementation((...parts) => (parts.at(-1) === '.worklets' ? dir : resolve(...parts)));
      emit('legacy/gestureStateManager.js');
      const [file] = fs.readdirSync(dir);
      const read = () => fs.readFileSync(path.join(dir, file), 'utf8');
      const before = read();
      expect(before).toContain('export default');

      // Worklets removes a failed write's temporary file asynchronously.
      let cleanup = Promise.resolve();
      jest.spyOn(fs, 'rm').mockImplementationOnce((target, options, callback) => {
        cleanup = new Promise<void>((finish) => {
          rm(target, options, (error) => {
            callback(error);
            finish();
          });
        });
      });

      let during: string | undefined;
      jest.spyOn(fs, 'writeFileSync').mockImplementationOnce((target, data, options) => {
        // Read after the truncating open, before the first byte of the second copy.
        const fd = fs.openSync(String(target), 'w');
        try {
          during = read();
          if (outcome === 'fails') throw new Error('injected write failure');
          writeFileSync(fd, data, options);
        } finally {
          fs.closeSync(fd);
        }
      });
      const rewrite = () => emit('v3/gestureStateManager.js');
      if (outcome === 'fails') expect(rewrite).toThrow('injected write failure');
      else rewrite();

      const stripSourceMap = (code: string) => code.replace(/^\/\/# workletSourceMap=.*$/m, '');
      expect(during).toBe(before);
      if (outcome === 'fails') {
        expect(read()).toBe(before);
      } else {
        // Worklets 0.14 embeds per-file //# workletSourceMap metadata; the published code body stays intact.
        expect(stripSourceMap(read())).toBe(stripSourceMap(before));
      }
      await cleanup;
      expect(fs.readdirSync(dir)).toEqual([file]);
    } finally {
      jest.restoreAllMocks();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
