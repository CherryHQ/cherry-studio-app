import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const { transformSync } = require('@babel/core');
const plugin = require('react-native-worklets/plugin');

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
