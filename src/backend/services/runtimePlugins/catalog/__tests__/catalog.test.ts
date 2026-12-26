import { planRuntimePlugins, RuntimeCatalogSchema, type RuntimePluginPin } from '..';
import {
  base,
  linux,
  manifest,
  node,
  nodeRelease,
  python,
  pythonRelease,
  target,
  tool,
} from '../../__tests__/_fixtures';

function plan(pins: RuntimePluginPin[], releases: unknown[] = manifest.releases) {
  return planRuntimePlugins(RuntimeCatalogSchema.parse({ format: 1, releases }), pins, target);
}

test('separate tool choices share the same Linux and count common package bytes only once', () => {
  expect(plan([linux]).releases.map((r) => r.id)).toEqual(['linux']);
  expect(plan([python]).releases.map((r) => r.id)).toEqual(['linux', 'python']);
  const selected = plan([node, python, node]);
  expect(selected.releases.map((r) => r.id)).toEqual(['linux', 'node', 'python']);
  expect(selected.assets).toHaveLength(6);
  expect(selected.bytes).toBe(60);
  expect(selected.extraDiskBytes).toBe(90);
});

test('preserves an explicit version through a transitive dependency without silently upgrading', () => {
  const cli = { id: 'custom-tool', version: '1.2+test' };
  const selected = plan(
    [cli],
    [
      base,
      { ...nodeRelease, version: '25' },
      nodeRelease,
      { ...tool(cli, '6'), requires: [node], extraDiskBytes: null },
    ],
  );
  expect(selected.releases.map((r) => r.version)).toEqual([
    linux.version,
    node.version,
    cli.version,
  ]);
  expect(selected.extraDiskBytes).toBeNull();
});

test('rejects incomplete, ambiguous or cyclic dependency graphs before a transfer', () => {
  expect(() => plan([])).toThrow('empty');
  expect(() => plan([node], [nodeRelease])).toThrow('missing');
  expect(() => plan([node], [base, nodeRelease, nodeRelease])).toThrow('duplicate');
  expect(() =>
    plan(
      [node],
      [
        { ...nodeRelease, requires: [python] },
        { ...pythonRelease, requires: [node] },
      ],
    ),
  ).toThrow('cycle');
});

test('incompatible Linux builds cannot be combined and a one-sided conflict works in either order', () => {
  const other = { ...linux, version: 'debian-13' };
  expect(() =>
    plan(
      [node, python],
      [
        base,
        { ...base, ...other, libc: 'glibc' },
        nodeRelease,
        { ...pythonRelease, requires: [other] },
      ],
    ),
  ).toThrow('conflict');
  for (const pins of [
    [node, python],
    [python, node],
  ]) {
    expect(() =>
      plan(pins, [base, { ...nodeRelease, conflicts: ['python'] }, pythonRelease]),
    ).toThrow('conflict');
  }
});

test.each([{ architecture: 'x86_64' }, { kernelAbi: 8 }, { protocol: 2 }])(
  'checks the selected base against the guest target %p',
  (mismatch) => {
    expect(() =>
      planRuntimePlugins(RuntimeCatalogSchema.parse(manifest), [node], { ...target, ...mismatch }),
    ).toThrow('incompatible');
  },
);

test('rejects invalid asset identities, path traversal and unsafe totals', () => {
  const kernel = base.kernel;
  for (const changes of [
    { tag: '..' },
    { name: '../etc' },
    { name: '%2e%2e' },
    { bytes: 0 },
    { sha256: 'f' },
  ]) {
    expect(
      RuntimeCatalogSchema.safeParse({
        format: 1,
        releases: [{ ...base, kernel: { ...kernel, ...changes } }],
      }).success,
    ).toBe(false);
  }
  for (const changes of [
    { name: base.host.name },
    { sha256: base.host.sha256, bytes: 1 },
    { bytes: Number.MAX_SAFE_INTEGER },
  ]) {
    expect(() => plan([linux], [{ ...base, kernel: { ...kernel, ...changes } }])).toThrow(
      'invalid-asset',
    );
  }
  expect(() =>
    plan([node], [base, { ...nodeRelease, packages: [{ ...kernel, sha256: 'a'.repeat(64) }] }]),
  ).toThrow('invalid-asset');
});

test('tools cannot claim the host identity or add privileged files', () => {
  for (const changes of [{ id: 'linux' }, { host: base.host }, { requires: [] }, { checks: [] }]) {
    expect(
      RuntimeCatalogSchema.safeParse({ format: 1, releases: [{ ...nodeRelease, ...changes }] })
        .success,
    ).toBe(false);
  }
});
