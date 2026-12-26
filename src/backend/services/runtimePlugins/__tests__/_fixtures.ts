import type { RuntimePluginPin } from '../catalog';

export const target = { protocol: 1, architecture: 'aarch64', kernelAbi: 7 };
export const linux = { id: 'linux', version: 'alpine-3.24.4' };
export const node = { id: 'node', version: '24.24.0-r0' };
export const python = { id: 'python', version: '3.14.11-r0' };

export function asset(name: string, digit: string) {
  return { tag: 'runtime-1', name, bytes: 10, sha256: digit.repeat(64) };
}

const common = { publisher: 'Example', license: 'MIT', extraDiskBytes: 30 };
export const base = {
  ...common,
  ...linux,
  ...target,
  kind: 'linux',
  libc: 'musl',
  host: asset('host.js', '1'),
  kernel: asset('kernel.wasm', '2'),
  rootfs: asset('alpine.erofs', '3'),
  checks: [['uname', '-m']],
};

export function tool(pin: RuntimePluginPin, digit: string) {
  return {
    ...common,
    ...pin,
    kind: 'tool',
    requires: [linux],
    packages: [asset(pin.id + '.apk', digit), asset('shared.apk', 'a')],
    checks: [[pin.id, '--version']],
  };
}

export const nodeRelease = {
  ...tool(node, '4'),
  checks: [
    ['node', '-v'],
    ['npm', '-v'],
  ],
};
export const pythonRelease = {
  ...tool(python, '5'),
  checks: [
    ['python', '-V'],
    ['pip', '-V'],
  ],
};
export const manifest = { format: 1, releases: [base, nodeRelease, pythonRelease] };
