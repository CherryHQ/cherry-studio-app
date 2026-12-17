import {
  decodeCherryAppArchive,
  encodeCherryAppArchive,
  MINI_APP_FORMAT,
  MINI_APP_FORMAT_VERSION,
  MINI_APP_MAX_VERSIONS,
  MiniAppProtocolError,
} from '../index';

describe('.cherryapp codec', () => {
  const baseManifest = {
    name: 'Expense Tracker',
    description: 'Track daily coffee and meals offline',
    icon: 'list-checks' as const,
    tone: 'green' as const,
    pinnedToMore: true,
    sourceFilename: 'expenses.html',
  };

  test('round-trips manifest, HTML, bounded version snapshots, and isolated KV/table data', () => {
    const encoded = encodeCherryAppArchive({
      manifest: baseManifest,
      html: '<!doctype html><html><head><title>Expenses</title></head><body><h1>Hi</h1></body></html>',
      exportedAt: 1_700_000_000_000,
      versions: [
        { version: 1, html: '<p>v1</p>', summary: 'Initial', createdAt: 100 },
        { version: 2, html: '<p>v2</p>', summary: 'Updated', createdAt: 200 },
      ],
      data: {
        kv: { currency: 'USD', budget: 500 },
        tables: {
          expenses: [
            { id: 'r1', data: { title: 'Coffee', amount: 4.5 }, createdAt: 10, updatedAt: 10 },
          ],
        },
      },
    });

    const parsed = JSON.parse(encoded) as Record<string, unknown>;
    expect(parsed.format).toBe(MINI_APP_FORMAT);
    expect(parsed.formatVersion).toBe(MINI_APP_FORMAT_VERSION);
    expect(typeof parsed.checksum).toBe('string');

    const decoded = decodeCherryAppArchive(encoded);
    expect(decoded.manifest).toEqual(baseManifest);
    expect(decoded.versions.map((v) => v.version)).toEqual([2, 1]);
    expect(decoded.data.kv).toEqual({ currency: 'USD', budget: 500 });
    expect(decoded.data.tables.expenses).toEqual([
      { id: 'r1', data: { title: 'Coffee', amount: 4.5 }, createdAt: 10, updatedAt: 10 },
    ]);
  });

  test('rejects tampered archives with checksum mismatch', () => {
    const encoded = encodeCherryAppArchive({
      manifest: baseManifest,
      html: '<p>Original</p>',
      exportedAt: 1000,
    });
    const tampered = encoded.replace('<p>Original</p>', '<p>Tampered</p>');
    expect(() => decodeCherryAppArchive(tampered)).toThrow(MiniAppProtocolError);
    expect(() => decodeCherryAppArchive(tampered)).toThrow(/checksum/i);
  });

  test('rejects prototype-pollution keys inside data tables', () => {
    const poisoned = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, never>;
    expect(() =>
      encodeCherryAppArchive({
        manifest: baseManifest,
        html: '<p>Safe</p>',
        data: {
          kv: {},
          tables: {
            items: [{ id: '1', data: poisoned, createdAt: 1, updatedAt: 1 }],
          },
        },
      }),
    ).toThrow(MiniAppProtocolError);
  });

  test('caps exported versions at the 10-version retention limit', () => {
    const versions = Array.from({ length: 14 }, (_, index) => ({
      version: index + 1,
      html: `<p>v${index + 1}</p>`,
      summary: `v${index + 1}`,
      createdAt: (index + 1) * 10,
    }));
    const encoded = encodeCherryAppArchive({
      manifest: baseManifest,
      html: '<p>v14</p>',
      versions,
    });
    const decoded = decodeCherryAppArchive(encoded);
    expect(decoded.versions).toHaveLength(MINI_APP_MAX_VERSIONS);
    expect(decoded.versions[0]?.version).toBe(14);
    expect(decoded.versions.at(-1)?.version).toBe(5);
  });
});
