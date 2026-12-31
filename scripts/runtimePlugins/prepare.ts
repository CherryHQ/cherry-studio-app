import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { z } from 'zod';

import { readWorkspaceBase } from '../../plugins/withWorkspaceRunner/base';
import { RuntimeAssetSchema } from '../../src/backend/services/runtimePlugins/catalog';
import { fileEvidence } from '../release/shared';
import { fetchRuntimeInputs } from './fetchInputs';
import { stageRuntime } from './stage';

const digest = RuntimeAssetSchema.shape.sha256;
const RetainedChannel = z.strictObject({
  protocol: z.int().positive(),
  architecture: z.string().min(1),
  kernelAbi: z.int().positive(),
  hosts: z.array(digest).min(1),
  catalogs: z.array(RuntimeAssetSchema).min(1),
});

function retainPrevious(source: string, assets: string) {
  if (!existsSync(source)) return;
  if (!lstatSync(source).isDirectory()) throw new Error('Invalid retained runtime directory');
  const name = 'workspace-runner.json';
  const channel = RetainedChannel.parse(JSON.parse(readFileSync(join(source, name), 'utf8')));
  // A missing old base would strand its pinned projects when the app bundle is replaced.
  readWorkspaceBase(channel, source);
  renameSync(source, assets);
  rmSync(join(assets, name));
  return channel;
}

export async function prepareRunnerRuntime() {
  const { CHERRY_RUNTIME_INPUT_SHA256, RUNNER_TEMP, XDG_CACHE_HOME } = process.env;
  if (!RUNNER_TEMP) throw new Error('Missing runner temporary directory');
  const cache = resolve(
    XDG_CACHE_HOME || join(homedir(), '.cache'),
    'cherry-studio-app/runtime-inputs',
  );
  const result = await prepareRuntimeBuild(
    cache,
    CHERRY_RUNTIME_INPUT_SHA256 || undefined,
    resolve(RUNNER_TEMP),
  );
  console.log('Workspace release', result.catalog.tag);
  console.log('Current host SHA-256', result.channel.hosts[0]);
  console.log('Catalog SHA-256', result.catalog.sha256);
  return result;
}

/** Prepare one channel per native build job. */
export async function prepareRuntimeBuild(
  cache: string,
  inputsDigest: string | undefined,
  temp: string,
) {
  if (inputsDigest !== undefined && !digest.safeParse(inputsDigest).success)
    throw new Error('Expected CHERRY_RUNTIME_INPUT_SHA256 for a reviewed runtime archive');
  const root = mkdtempSync(join(temp, 'cherry-runtime-'));
  const work = join(root, 'work');
  const assets = join(root, 'assets');
  try {
    mkdirSync(work);
    const payload = join(work, 'payload');
    mkdirSync(payload);
    const options = {
      env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, TMPDIR: work },
      stdio: 'inherit',
    } as const;
    if (inputsDigest === undefined) {
      inputsDigest = fetchRuntimeInputs(cache, payload);
    } else {
      const archive = join(work, 'inputs.tar');
      copyFileSync(join(cache, inputsDigest + '.tar'), archive);
      if ((await fileEvidence(archive)).sha256 !== inputsDigest)
        throw new Error('Workspace input archive failed integrity verification');
      execFileSync('/usr/bin/tar', ['-xf', archive, '-C', payload], options);
    }
    const previous = retainPrevious(join(payload, 'retained'), assets);
    const input = join(payload, 'input');
    execFileSync(
      process.execPath,
      [
        '--experimental-wasm-jspi',
        resolve('scripts/bundleRuntimeHost.mjs'),
        join(payload, 'tools'),
        input,
      ],
      options,
    );

    const channel = stageRuntime(input, assets, { inputsDigest, previous });
    readWorkspaceBase(channel, assets);
    const catalog = channel.catalogs[0]!;
    return { channel, assets, catalog };
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
